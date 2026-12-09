import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { rateLimit } from "@/lib/ratelimit";
import { requireModule } from "@/lib/modules/guard";
import { giftCardBalance, redeemGiftCard } from "@/lib/giftcards/data";
import { validateGiftCardCode, normalizeGiftCardCode } from "@/lib/giftcards/code";
import { writeAudit } from "@/lib/audit";
import { ipFromHeaders, logSecurityEvent } from "@/lib/security/events";

/**
 * Phase 58 — gift card at the till.
 *
 *   GET  ?code=XXXX-…        → balance (masked card, last 4)
 *   POST { code, orderId, amountMinor?, clientPaymentId }
 *        → card se order ki payment; balance server par kam hota hai
 *
 * Rate limit: gift card code guessing ko rokne ke liye (5/min per session).
 * Galat code par security event bhi likha jata hai.
 */

const redeemSchema = z.object({
  code: z.string().min(8).max(32),
  orderId: z.string().uuid(),
  amountMinor: z.number().int().positive().max(100_000_000).optional(),
  clientPaymentId: z.string().uuid(),
});

async function session() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? await verifyPinSession(token) : null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const current = await session();
  if (!current?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const blocked = await requireModule(current.tenantId, "gift_cards");
  if (blocked) return blocked;

  const tr = apiTr(request);
  const code = normalizeGiftCardCode(new URL(request.url).searchParams.get("code") ?? "");
  const check = validateGiftCardCode(code);

  if (!check.ok) {
    return NextResponse.json(
      { error: "invalid_code", reason: check.reason, message: tr("That gift card code is not valid.") },
      { status: 400 },
    );
  }

  const limited = await rateLimit(`giftcard:${current.profileId}`, 20, 60);
  if (!limited.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const card = await giftCardBalance(current.tenantId, check.code);
  if (!card) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({
    masked: card.masked,
    last4: card.last4,
    balanceMinor: card.balanceMinor,
    isActive: card.isActive,
    expiresOn: card.expiresOn,
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const current = await session();
  if (!current?.tenantId || !current.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const blocked = await requireModule(current.tenantId, "gift_cards");
  if (blocked) return blocked;

  const limited = await rateLimit(`giftcard-redeem:${current.profileId}`, 10, 60);
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "rate_limited", message: tr("Too many attempts — try again shortly.") },
      { status: 429 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = redeemSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const check = validateGiftCardCode(parsed.data.code);
  if (!check.ok) {
    await logSecurityEvent({
      tenantId: current.tenantId,
      branchId: current.branchId,
      profileId: current.profileId,
      kind: "permission_denied",
      detail: { reason: "gift_card_invalid", code_reason: check.reason },
      ip: ipFromHeaders(request.headers),
    });
    return NextResponse.json(
      { error: "invalid_code", reason: check.reason, message: tr("That gift card code is not valid.") },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, total_minor, status")
    .eq("tenant_id", current.tenantId)
    .eq("id", parsed.data.orderId)
    .maybeSingle();

  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (order.status === "voided") {
    return NextResponse.json(
      { error: "voided_order", message: tr("This order was voided.") },
      { status: 409 },
    );
  }

  const { data: paidRows } = await admin
    .from("order_payments")
    .select("amount_minor")
    .eq("tenant_id", current.tenantId)
    .eq("order_id", parsed.data.orderId)
    .eq("status", "captured");

  const paidMinor = (paidRows as Array<{ amount_minor: number | string }> | null)?.reduce(
    (sum, row) => sum + Number(row.amount_minor),
    0,
  ) ?? 0;
  const dueMinor = Math.max(0, Number(order.total_minor) - paidMinor);

  if (dueMinor <= 0) {
    return NextResponse.json(
      { error: "already_paid", message: tr("This order is already fully paid.") },
      { status: 409 },
    );
  }

  const result = await redeemGiftCard({
    tenantId: current.tenantId,
    code: check.code,
    orderId: parsed.data.orderId,
    amountMinor: parsed.data.amountMinor ?? dueMinor,
    clientPaymentId: parsed.data.clientPaymentId,
    dueMinor,
    receivedBy: current.profileId,
  });

  if (!result.ok) {
    const messages: Record<string, string> = {
      not_found: tr("That gift card is not in this restaurant."),
      inactive: tr("That gift card is not active."),
      expired: tr("That gift card has expired."),
      insufficient_balance: tr("The gift card balance is lower than the amount."),
      no_balance: tr("The gift card has no balance left."),
      amount_too_low: tr("Enter an amount first."),
      redeem_failed: tr("The gift card payment could not be saved."),
    };

    return NextResponse.json(
      { error: result.error, balanceMinor: result.balanceMinor ?? null, message: messages[result.error] ?? messages.redeem_failed },
      { status: result.error === "not_found" ? 404 : 409 },
    );
  }

  await writeAudit({
    tenantId: current.tenantId,
    actorId: current.profileId,
    action: "payment.recorded",
    entityType: "order",
    entityId: parsed.data.orderId,
    after: {
      method: "gift_card",
      amount_minor: result.amountMinor,
      balance_after_minor: result.balanceAfterMinor,
      idempotent: result.idempotent,
    },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({
    ok: true,
    paymentId: result.paymentId,
    amountMinor: result.amountMinor,
    balanceAfterMinor: result.balanceAfterMinor,
    idempotent: result.idempotent,
  });
}

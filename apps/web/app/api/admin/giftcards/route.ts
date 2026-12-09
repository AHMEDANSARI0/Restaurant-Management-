import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { canDo } from "@/lib/auth/permission-service";
import { requireModule } from "@/lib/modules/guard";
import { issueGiftCard } from "@/lib/giftcards/data";
import { defaultExpiry, generateGiftCardCode, maskGiftCardCode, normalizeGiftCardCode } from "@/lib/giftcards/code";
import { writeAudit } from "@/lib/audit";
import { ipFromHeaders } from "@/lib/security/events";

/**
 * Phase 58 — gift card issue (admin).
 *
 * Plain code **ek dafa** response mein aata hai (print/physical card ke liye);
 * DB mein sirf SHA-256 hash aur aakhri 4 digits rehte hain. Is liye card kho
 * jaye to bhi DB se code wapas nahi nikala ja sakta — sirf naya issue hota hai.
 */

const bodySchema = z.object({
  action: z.literal("issue"),
  amountMinor: z.number().int().min(1).max(10_000_000),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  note: z.string().max(200).nullish(),
  /** Batch: ek waqt mein kai card (gift card packs). */
  count: z.number().int().min(1).max(20).default(1),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const pinSession = token ? await verifyPinSession(token) : null;
  const actor = await getActor();
  const scope = await resolveAdminScope();

  const tenantId = pinSession?.tenantId ?? actor?.tenantId ?? scope?.tenantId ?? null;
  const role = pinSession?.role ?? actor?.role ?? "";

  if (!tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const blocked = await requireModule(tenantId, "gift_cards");
  if (blocked) return blocked;

  // Gift card paisa hai — sirf manager/owner (settlement permission).
  if (!(await canDo(tenantId, role, "payments.confirm"))) {
    return NextResponse.json(
      { error: "forbidden", message: tr("Only a manager or owner can issue gift cards.") },
      { status: 403 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const expiresOn = parsed.data.expiresOn ?? defaultExpiry();
  const cards: Array<{ code: string; masked: string; id: string }> = [];

  for (let i = 0; i < parsed.data.count; i += 1) {
    const code = normalizeGiftCardCode(generateGiftCardCode());
    const result = await issueGiftCard({
      tenantId,
      code,
      amountMinor: parsed.data.amountMinor,
      expiresOn,
      note: parsed.data.note ?? null,
      issuedBy: actor?.profileId ?? pinSession?.profileId ?? null,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: "issue_failed", message: tr("The gift card could not be issued."), detail: result.error },
        { status: 500 },
      );
    }

    cards.push({ code, masked: maskGiftCardCode(code), id: result.id });
  }

  await writeAudit({
    tenantId,
    actorId: actor?.profileId ?? pinSession?.profileId ?? null,
    action: "payment.recorded",
    entityType: "gift_card",
    entityId: cards[0]?.id ?? null,
    after: {
      issued: cards.length,
      amount_minor: parsed.data.amountMinor,
      total_minor: parsed.data.amountMinor * cards.length,
      expires_on: expiresOn,
    },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({
    ok: true,
    expiresOn,
    cards: cards.map((card) => ({ code: card.code, masked: card.masked, id: card.id })),
  });
}

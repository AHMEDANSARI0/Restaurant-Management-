import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { rateLimit } from "@/lib/ratelimit";
import { verifyPin } from "@/lib/auth/pin-verify";
import { canApprove, overrideDecision, overrideExpiry } from "@/lib/auth/override-policy";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { logSecurityEvent, ipFromHeaders } from "@/lib/security/events";
import { writeAudit } from "@/lib/audit";

/**
 * Phase 58 — manager override.
 *
 * Cashier limit se zyada refund/void/discount karna chahta hai to manager apna
 * **PIN** daalta hai. Badle mein ek one-time token milta hai jo 10 minute tak
 * chalta hai, ek dafa, usi action aur order ke liye. DB mein sirf hash jata hai.
 *
 * Ye "PIN bata do" wala kaam nahi hai: cashier ko manager ka PIN nahi milta —
 * manager khud keypad par daalta hai (POS par bhi yahi screen hai).
 */

const bodySchema = z.object({
  action: z.enum(["refund", "void", "discount", "price_change", "drawer"]),
  amountMinor: z.number().int().min(0).max(100_000_000).optional(),
  orderId: z.string().uuid().optional(),
  /** Manager ka profile id + PIN (manager khud daalta hai). */
  managerProfileId: z.string().uuid(),
  pin: z.string().min(4).max(8),
  reason: z.string().max(200).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = sessionToken ? await verifyPinSession(sessionToken) : null;

  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limited = await rateLimit(`override:${session.profileId}`, 8, 60);
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "rate_limited", message: tr("Too many attempts — wait a minute.") },
      { status: 429 },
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

  const settings = await loadSecuritySettings(session.tenantId);

  // Manager ka PIN usi hisaab se check hota hai jo lock screen par (lockout ke sath).
  const verified = await verifyPin({
    tenantId: session.tenantId,
    profileId: parsed.data.managerProfileId,
    pin: parsed.data.pin,
    ip: ipFromHeaders(request.headers),
    branchId: session.branchId,
    settings,
  });

  if (!verified.ok) {
    return NextResponse.json(
      {
        error: verified.reason === "locked" ? "locked" : "invalid",
        message:
          verified.reason === "locked"
            ? tr("That manager PIN is locked — try later.")
            : tr("Wrong manager PIN."),
      },
      { status: verified.reason === "locked" ? 423 : 401 },
    );
  }

  if (!canApprove(verified.profile.role)) {
    return NextResponse.json(
      { error: "not_a_manager", message: tr("Only a manager or owner can approve this.") },
      { status: 403 },
    );
  }

  const decision = overrideDecision({
    action: parsed.data.action,
    role: "cashier", // request karne wala staff
    amountMinor: parsed.data.amountMinor ?? 0,
  });

  // Manager ka PIN hi approval hai — yahan decision sirf record ke liye.
  const overrideToken = randomUUID();
  const tokenHash = createHash("sha256").update(overrideToken).digest("hex");
  const admin = createAdminClient();

  const { error } = await admin.from("manager_overrides").insert({
    tenant_id: session.tenantId,
    branch_id: session.branchId,
    action: parsed.data.action,
    order_id: parsed.data.orderId ?? null,
    amount_minor: parsed.data.amountMinor ?? null,
    requested_by: session.profileId,
    approved_by: verified.profile.id,
    reason: parsed.data.reason ?? null,
    token_hash: tokenHash,
    expires_at: overrideExpiry(),
  });

  if (error) {
    return NextResponse.json(
      { error: "override_failed", message: tr("The approval could not be saved.") },
      { status: 500 },
    );
  }

  await writeAudit({
    tenantId: session.tenantId,
    actorId: verified.profile.id,
    action: "security.settings_updated",
    entityType: "manager_override",
    entityId: parsed.data.orderId ?? null,
    after: {
      approved_action: parsed.data.action,
      amount_minor: parsed.data.amountMinor ?? null,
      requested_by: session.profileId,
      needed: decision.needsApproval,
    },
    ip: ipFromHeaders(request.headers),
  });

  await logSecurityEvent({
    tenantId: session.tenantId,
    branchId: session.branchId,
    profileId: verified.profile.id,
    kind: "permission_denied",
    detail: { override: parsed.data.action, requested_by: session.profileId },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({
    ok: true,
    token: overrideToken,
    expiresAt: overrideExpiry(),
    approvedBy: { id: verified.profile.id, name: verified.profile.fullName },
  });
}

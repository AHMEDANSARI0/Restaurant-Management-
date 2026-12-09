import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { ipFromHeaders, logSecurityEvent } from "@/lib/security/events";
import { requireSensitive } from "@/lib/auth/permission-service";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { rateLimit } from "@/lib/ratelimit";
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUri,
  verifyTotp,
} from "@/lib/security/totp";

/**
 * Phase 57 — 2FA (TOTP) enroll / verify / disable.
 *
 * Flow:
 *   1. POST {action:"enroll"}  -> naya secret bana kar `profile_mfa_secrets` mein
 *      rakha jata hai (enabled_at khali) aur otpauth URI wapas milta hai.
 *      Screen us URI ko QR mein badal deti hai; secret ek dafa dikhta hai.
 *   2. POST {action:"verify", code} -> pehla code sahi hone par enabled_at set.
 *   3. POST {action:"disable"} -> sirf owner/manager (security.manage) aur tab
 *      jab code do; ek dafa band hone par dobara enroll karna padega.
 *
 * Secret kabhi response mein plain wapas nahi jata (enroll ke ilawa, jahan naya
 * secret dikhana zaroori hai).
 */

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enroll") }),
  z.object({ action: z.literal("verify"), code: z.string().min(6).max(10) }),
  z.object({ action: z.literal("disable"), code: z.string().min(6).max(14) }),
]);

async function currentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? await verifyPinSession(token) : null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await currentSession();
  if (!session?.tenantId || !session.profileId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("profile_mfa")
    .select("enabled_at, last_used_at, failed_attempts")
    .eq("tenant_id", session.tenantId)
    .eq("profile_id", session.profileId)
    .maybeSingle();

  return NextResponse.json({
    enrolled: Boolean(data?.enabled_at),
    enabledAt: (data?.enabled_at as string | null) ?? null,
    lastUsedAt: (data?.last_used_at as string | null) ?? null,
    failedAttempts: Number(data?.failed_attempts ?? 0),
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const ip = ipFromHeaders(request.headers);
  const session = await currentSession();

  if (!session?.tenantId || !session.profileId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limited = await rateLimit(`mfa:${session.profileId}`, 10, 300);
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "rate_limited", message: tr("Too many attempts — try again in 5 minutes.") },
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

  const admin = createAdminClient();
  const tenantId = session.tenantId;
  const profileId = session.profileId;

  if (parsed.data.action === "enroll") {
    const secret = generateTotpSecret();
    const recoveryCodes = generateRecoveryCodes();

    // Purana secret ho to badal dein — dobara enroll ka matlab naya device.
    const { error: upsertError } = await admin.from("profile_mfa_secrets").upsert(
      {
        profile_id: profileId,
        tenant_id: tenantId,
        secret,
        recovery_hashes: recoveryCodes.map(hashRecoveryCode),
      },
      { onConflict: "profile_id" },
    );

    if (upsertError) {
      return NextResponse.json(
        { error: "enroll_failed", message: tr("Could not set up two-factor — please try again.") },
        { status: 500 },
      );
    }

    // enabled_at abhi khali: pehla code verify hone par set hoga.
    await admin.from("profile_mfa").upsert(
      {
        tenant_id: tenantId,
        profile_id: profileId,
        enabled_at: null,
        failed_attempts: 0,
        locked_until: null,
      },
      { onConflict: "tenant_id,profile_id" },
    );

    return NextResponse.json({
      ok: true,
      secret,
      otpauthUri: otpauthUri({ secret, account: session.profileId }),
      recoveryCodes,
    });
  }

  const { data: secretRow } = await admin
    .from("profile_mfa_secrets")
    .select("secret, recovery_hashes")
    .eq("profile_id", profileId)
    .maybeSingle();

  if (!secretRow) {
    return NextResponse.json(
      { error: "not_enrolled", message: tr("Set up two-factor authentication first.") },
      { status: 409 },
    );
  }

  const code = parsed.data.code;
  const valid = verifyTotp(secretRow.secret as string, code);

  if (!valid) {
    await logSecurityEvent({
      tenantId,
      branchId: session.branchId,
      profileId,
      kind: "mfa_fail",
      detail: { action: parsed.data.action },
      ip,
    });
    return NextResponse.json(
      { error: "invalid_code", message: tr("Wrong code — check the phone clock.") },
      { status: 401 },
    );
  }

  if (parsed.data.action === "verify") {
    await admin
      .from("profile_mfa")
      .update({ enabled_at: new Date().toISOString(), failed_attempts: 0 })
      .eq("tenant_id", tenantId)
      .eq("profile_id", profileId);

    await logSecurityEvent({
      tenantId,
      branchId: session.branchId,
      profileId,
      kind: "mfa_enrolled",
      detail: {},
      ip,
    });

    return NextResponse.json({ ok: true, enrolled: true });
  }

  // disable — sensitive: security.manage chahiye
  try {
    await requireSensitive({
      tenantId,
      role: session.role,
      profileId,
      branchId: session.branchId,
      action: "security-settings",
      ip,
    });
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      return NextResponse.json(
        { error: "forbidden", message: tr("Only an owner or manager can turn off two-factor.") },
        { status: 403 },
      );
    }
    throw err;
  }

  await admin.from("profile_mfa").delete().eq("tenant_id", tenantId).eq("profile_id", profileId);
  await admin.from("profile_mfa_secrets").delete().eq("profile_id", profileId);

  await logSecurityEvent({
    tenantId,
    branchId: session.branchId,
    profileId,
    kind: "mfa_fail",
    detail: { action: "disabled" },
    ip,
  });

  return NextResponse.json({ ok: true, enrolled: false });
}

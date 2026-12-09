import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, signPinSession, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { rateLimit } from "@/lib/ratelimit";
import { apiTr } from "@/lib/i18n/api";
import { verifyPin } from "@/lib/auth/pin-verify";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { ipFromHeaders, logSecurityEvent } from "@/lib/security/events";
import { matchRecoveryCode } from "@/lib/security/totp";

/**
 * Phase 57 — lock screen se wapas andar.
 *
 * Do kaam:
 *   1. Wohi banda PIN daal kar unlock kare.
 *   2. Doosra staff member (`profileId` bhej kar) quick switch kare — pehle wale
 *      ka session band, naya session usi device par.
 *
 * Har nateeja security_events mein jata hai: kaun aaya, kis ne galat PIN maara,
 * kis ne switch kiya. Isi se pata chalta hai ke "raat 11 baje kaun andar tha".
 */

const bodySchema = z.object({
  pin: z.string().min(4).max(8),
  profileId: z.string().uuid().optional(),
  /** 2FA code ya recovery code (agar tenant ne lazmi kiya ho). */
  mfaCode: z.string().min(6).max(14).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const ip = ipFromHeaders(request.headers);

  const cookieStore = await cookies();
  const currentToken = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const current = currentToken ? await verifyPinSession(currentToken) : null;

  if (!current || !current.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limited = await rateLimit(`unlock:${ip ?? "unknown"}:${current.tenantId}`, 12, 60);
  if (!limited.allowed) {
    await logSecurityEvent({
      tenantId: current.tenantId,
      profileId: current.profileId,
      kind: "rate_limited",
      detail: { route: "unlock" },
      ip,
    });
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

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const settings = await loadSecuritySettings(current.tenantId);
  const targetProfileId = parsed.data.profileId ?? current.profileId;

  // Quick switch sirf tab jab banda badla ja raha ho; warna wohi unlock.
  const isSwitch = targetProfileId !== current.profileId;

  const result = await verifyPin({
    tenantId: current.tenantId,
    profileId: targetProfileId,
    pin: parsed.data.pin,
    ip,
    branchId: current.branchId,
    settings,
  });

  if (!result.ok) {
    if (result.reason === "locked") {
      return NextResponse.json(
        {
          error: "locked",
          lockedForMs: result.lockedForMs ?? settings.lockout.minutes * 60_000,
          message: tr("This PIN is locked — try again later."),
        },
        { status: 423 },
      );
    }

    return NextResponse.json(
      {
        error: "invalid",
        remaining: result.remaining ?? null,
        message: tr("Wrong PIN."),
      },
      { status: 401 },
    );
  }

  // 2FA: sirf jab tenant ne lazmi kiya ho aur banda owner/manager ho.
  const needsMfa = settings.mfaRequired && ["owner", "manager", "platform_admin"].includes(result.profile.role);

  if (needsMfa) {
    if (!parsed.data.mfaCode) {
      return NextResponse.json({ error: "mfa_required" }, { status: 401 });
    }

    const admin = createAdminClient();
    const { data: mfaRow } = await admin
      .from("profile_mfa")
      .select("enabled_at, failed_attempts, locked_until")
      .eq("tenant_id", current.tenantId)
      .eq("profile_id", result.profile.id)
      .maybeSingle();

    if (!mfaRow?.enabled_at) {
      // 2FA lazmi hai magar enroll nahi hua — andar na aane dein, owner ko bolein.
      await logSecurityEvent({
        tenantId: current.tenantId,
        profileId: result.profile.id,
        kind: "mfa_fail",
        detail: { reason: "not_enrolled" },
        ip,
      });
      return NextResponse.json(
        { error: "mfa_not_enrolled", message: tr("Set up two-factor authentication first.") },
        { status: 403 },
      );
    }

    const { data: secretRow } = await admin
      .from("profile_mfa_secrets")
      .select("secret, recovery_hashes")
      .eq("profile_id", result.profile.id)
      .maybeSingle();

    if (!secretRow) {
      return NextResponse.json({ error: "mfa_not_enrolled" }, { status: 403 });
    }

    const { verifyTotp } = await import("@/lib/security/totp");
    const hashes = (secretRow.recovery_hashes as string[] | null) ?? [];
    const recoveryHash = matchRecoveryCode(parsed.data.mfaCode, hashes);
    const totpOk = !recoveryHash && verifyTotp(secretRow.secret as string, parsed.data.mfaCode);

    if (!totpOk && !recoveryHash) {
      await admin
        .from("profile_mfa")
        .update({ failed_attempts: Number(mfaRow.failed_attempts ?? 0) + 1 })
        .eq("profile_id", result.profile.id);

      await logSecurityEvent({
        tenantId: current.tenantId,
        profileId: result.profile.id,
        kind: "mfa_fail",
        detail: { reason: "bad_code" },
        ip,
      });

      return NextResponse.json(
        { error: "mfa_invalid", message: tr("The two-factor code is wrong.") },
        { status: 401 },
      );
    }

    // Recovery code ek dafa chalta hai — use hone par hash hata dein.
    if (recoveryHash) {
      await admin
        .from("profile_mfa_secrets")
        .update({ recovery_hashes: hashes.filter((hash) => hash !== recoveryHash) })
        .eq("profile_id", result.profile.id);
    }

    await admin
      .from("profile_mfa")
      .update({ last_used_at: new Date().toISOString(), failed_attempts: 0 })
      .eq("profile_id", result.profile.id);

    await logSecurityEvent({
      tenantId: current.tenantId,
      profileId: result.profile.id,
      kind: "mfa_ok",
      detail: { recovery: Boolean(recoveryHash) },
      ip,
    });
  }

  const token = await signPinSession({
    profileId: result.profile.id,
    tenantId: result.profile.tenantId,
    branchId: result.profile.branchId ?? current.branchId,
    role: result.profile.role,
    deviceId: current.deviceId,
    lastActivity: Date.now(),
  });

  cookieStore.set(PIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });

  if (isSwitch) {
    await logSecurityEvent({
      tenantId: current.tenantId,
      branchId: current.branchId,
      profileId: result.profile.id,
      kind: "quick_switch",
      detail: { from: current.profileId, to: result.profile.id, role: result.profile.role },
      ip,
    });
  } else {
    await logSecurityEvent({
      tenantId: current.tenantId,
      branchId: current.branchId,
      profileId: result.profile.id,
      kind: "pin_ok",
      detail: { unlock: true },
      ip,
    });
  }

  return NextResponse.json({
    ok: true,
    switched: isSwitch,
    profile: {
      id: result.profile.id,
      name: result.profile.fullName,
      role: result.profile.role,
    },
  });
}

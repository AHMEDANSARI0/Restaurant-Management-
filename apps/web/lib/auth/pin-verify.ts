import bcrypt from "bcryptjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { isLocked, lockedRemainingMs, onFailure, onSuccess } from "@/lib/security/lockout";
import { loadSecuritySettings, type SecuritySettings } from "@/lib/auth/security-settings";
import { logSecurityEvent } from "@/lib/security/events";

/**
 * Phase 57 — PIN verify (lock screen aur quick switch, dono ke liye ek hi jagah).
 *
 * Login server action pehle se PIN+lockout karta tha, magar **unlock** aur
 * **quick switch** ka koi raasta hi nahi tha — yani lock lagne ke baad sirf
 * logout. Ye function wahi hisaab (settings se) dobara use karta hai.
 *
 * Har nateeja ek `PinVerifyResult` hai — thrown error nahi, taake route saaf
 * jawab de sake aur event bhi likh sake.
 */

export type PinVerifyResult =
  | {
      ok: true;
      profile: {
        id: string;
        tenantId: string;
        branchId: string | null;
        role: string;
        fullName: string;
      };
    }
  | { ok: false; reason: "invalid" | "locked"; lockedForMs?: number; remaining?: number };

export async function verifyPin(input: {
  tenantId: string;
  profileId: string;
  pin: string;
  ip?: string | null;
  branchId?: string | null;
  settings?: SecuritySettings;
}): Promise<PinVerifyResult> {
  const settings = input.settings ?? (await loadSecuritySettings(input.tenantId));
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("id, tenant_id, branch_id, role, full_name, pin_hash, is_active, failed_pin_attempts, locked_until")
    .eq("id", input.profileId)
    .eq("tenant_id", input.tenantId)
    .maybeSingle();

  if (!profile || !profile.is_active || !profile.pin_hash) {
    await logSecurityEvent({
      tenantId: input.tenantId,
      branchId: input.branchId ?? null,
      profileId: null,
      kind: "pin_fail",
      detail: { reason: "unknown_profile" },
      ip: input.ip,
    });
    return { ok: false, reason: "invalid" };
  }

  if (isLocked(profile.locked_until as string | null)) {
    return {
      ok: false,
      reason: "locked",
      lockedForMs: lockedRemainingMs(profile.locked_until as string | null),
    };
  }

  const matches = await bcrypt.compare(input.pin, profile.pin_hash as string);

  if (!matches) {
    const outcome = onFailure(
      {
        failedAttempts: Number(profile.failed_pin_attempts ?? 0),
        lockedUntil: (profile.locked_until as string | null) ?? null,
      },
      settings.lockout,
    );

    await admin
      .from("profiles")
      .update({ failed_pin_attempts: outcome.failedAttempts, locked_until: outcome.lockedUntil })
      .eq("id", profile.id);

    await logSecurityEvent({
      tenantId: input.tenantId,
      branchId: (profile.branch_id as string | null) ?? null,
      profileId: profile.id as string,
      kind: outcome.locked ? "pin_lock" : "pin_fail",
      detail: { attempts: outcome.failedAttempts, locked: outcome.locked },
      ip: input.ip,
    });

    return outcome.locked
      ? { ok: false, reason: "locked", lockedForMs: settings.lockout.minutes * 60_000 }
      : { ok: false, reason: "invalid", remaining: outcome.remaining };
  }

  const reset = onSuccess();
  await admin
    .from("profiles")
    .update({
      failed_pin_attempts: reset.failedAttempts,
      locked_until: reset.lockedUntil,
      last_login_at: new Date().toISOString(),
    })
    .eq("id", profile.id);

  return {
    ok: true,
    profile: {
      id: profile.id as string,
      tenantId: profile.tenant_id as string,
      branchId: (profile.branch_id as string | null) ?? null,
      role: profile.role as string,
      fullName: (profile.full_name as string) ?? "",
    },
  };
}

/**
 * 2FA wohi maangta hai jahan tenant ne lazmi kiya ho aur banda manager/owner ho
 * (kitchen staff ke phone par authenticator hona zaroori nahi).
 */
export function mfaApplies(settings: SecuritySettings, role: string): boolean {
  if (!settings.mfaRequired) return false;
  return role === "owner" || role === "manager" || role === "platform_admin";
}

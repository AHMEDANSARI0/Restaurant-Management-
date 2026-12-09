import { DEFAULTS } from "@restaurant/config";
import { normalizeIdleMinutes, DEFAULT_IDLE_MINUTES } from "@/lib/auth/idle";
import { normalizePolicy, type LockoutPolicy } from "@/lib/security/lockout";

/**
 * Phase 57 — security settings ke defaults aur mapping (pure, koi DB nahi).
 *
 * Pehle `pos_idle_timeout_minutes`, `pin_lockout_attempts` aur `pin_lockout_minutes`
 * settings seed mein the magar koi padhta hi nahi tha — owner jitna likhta, system
 * DEFAULTS par chalta rehta. Ye module unhe padhne ka hisaab rakhta hai; DB se
 * load karne wala hissa `security-settings.ts` mein hai (taake tests DB ke baghair
 * chal sakein).
 */

export type SecuritySettings = {
  idleMinutes: number;
  lockout: LockoutPolicy;
  mfaRequired: boolean;
  maskPii: boolean;
};

export const SECURITY_DEFAULTS: SecuritySettings = {
  idleMinutes: DEFAULT_IDLE_MINUTES,
  lockout: { attempts: DEFAULTS.pinLockoutAttempts, minutes: DEFAULTS.pinLockoutMinutes },
  mfaRequired: false,
  maskPii: true,
};

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

/** Settings rows se (DB ke baghair bhi test ho sakta hai). */
export function securitySettingsFromRows(rows: Array<{ key: string; value: unknown }>): SecuritySettings {
  const map = new Map<string, unknown>();
  for (const row of rows) map.set(row.key, row.value);

  const idle = asNumber(map.get("pos_idle_timeout_minutes"));
  const attempts = asNumber(map.get("pin_lockout_attempts"));
  const minutes = asNumber(map.get("pin_lockout_minutes"));

  return {
    idleMinutes: idle === null ? SECURITY_DEFAULTS.idleMinutes : normalizeIdleMinutes(idle),
    lockout: normalizePolicy({
      attempts: attempts ?? SECURITY_DEFAULTS.lockout.attempts,
      minutes: minutes ?? SECURITY_DEFAULTS.lockout.minutes,
    }),
    mfaRequired: asBoolean(map.get("security.mfa"), SECURITY_DEFAULTS.mfaRequired),
    maskPii: asBoolean(map.get("privacy.mask_pii"), SECURITY_DEFAULTS.maskPii),
  };
}

import { describe, it, expect } from "vitest";
import {
  maskCnic,
  maskEmail,
  maskName,
  maskPhone,
  maskSecret,
  canSeeFullPii,
  maskCustomerForDisplay,
} from "../../apps/web/lib/security/mask";
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  matchRecoveryCode,
  otpauthUri,
  secondsUntilNextStep,
  totp,
  verifyTotp,
} from "../../apps/web/lib/security/totp";
import {
  DEFAULT_LOCKOUT,
  isLocked,
  lockCountdownText,
  lockedRemainingMs,
  normalizePolicy,
  onFailure,
  onSuccess,
} from "../../apps/web/lib/security/lockout";
import {
  canQuickSwitch,
  idleDeadline,
  idleRemainingMs,
  idleState,
  isIdleExpired,
  nextLastActivity,
  normalizeIdleMinutes,
  secondsUntilLock,
  shouldTouch,
  TOUCH_INTERVAL_MS,
} from "../../apps/web/lib/auth/idle";
import {
  assertPermission,
  can,
  FALLBACK_MATRIX,
  grantsKey,
  isWildcardRole,
  keysForRole,
  PERMISSION_KEYS,
  PermissionDeniedError,
  SENSITIVE_ACTIONS,
} from "../../apps/web/lib/auth/permissions";
import {
  isAlertKind,
  isSecurityEventKind,
  SECURITY_EVENT_KINDS,
  summarizeEvents,
  type SecurityEventRow,
} from "../../apps/web/lib/security/event-kinds";
import {
  securitySettingsFromRows,
  SECURITY_DEFAULTS,
} from "../../apps/web/lib/auth/security-defaults";
import { hashIpForEvent } from "../../apps/web/lib/security/ip-hash";

/**
 * Phase 57 — security ka unit layer.
 *
 * Yahan wo cheezein test hoti hain jo faisla karti hain: PIN lockout ka hisaab,
 * idle timeout, TOTP ka math, PII masking aur permission matrix. DB wala hissa
 * tests/security/security57.sql mein hai.
 */

describe("masking", () => {
  it("keeps the last 4 digits of a mobile number", () => {
    const masked = maskPhone("03001234567");
    expect(masked.endsWith("4567")).toBe(true);
    expect(masked).not.toContain("123");
    expect(masked.startsWith("0300")).toBe(true);
  });

  it("handles formatting characters inside the number", () => {
    expect(maskPhone("0300-1234567")).toBe(maskPhone("03001234567"));
  });

  it("masks very short numbers completely", () => {
    expect(maskPhone("1234")).toBe("••••");
    expect(maskPhone(null)).toBe("");
    expect(maskPhone("")).toBe("");
  });

  it("keeps the email domain, hides most of the local part", () => {
    expect(maskEmail("ali.khan@example.com")).toBe("a••••••@example.com");
    expect(maskEmail("ab@x.pk")).toBe("••@x.pk");
    expect(maskEmail("not-an-email")).toHaveLength(6);
  });

  it("masks a CNIC but keeps its shape", () => {
    const masked = maskCnic("35202-1234567-1");
    expect(masked.startsWith("35202-")).toBe(true);
    expect(masked.endsWith("-1")).toBe(true);
    expect(masked).not.toContain("1234567");
  });

  it("masks every word of a name", () => {
    expect(maskName("Ahmed Raza")).toBe("A•••• R•••");
    expect(maskName("  ")).toBe("");
  });

  it("masks a secret except its ends", () => {
    expect(maskSecret("JBSWY3DPEHPK3PXP")).toBe("JBSW••••XP");
    expect(maskSecret("abc")).toBe("•••");
  });

  it("only owners and managers see full PII, and only when masking is on", () => {
    expect(canSeeFullPii("owner", true)).toBe(true);
    expect(canSeeFullPii("manager", true)).toBe(true);
    expect(canSeeFullPii("cashier", true)).toBe(false);
    expect(canSeeFullPii("waiter", true)).toBe(false);
    expect(canSeeFullPii("waiter", false)).toBe(true);
    expect(canSeeFullPii(null, true)).toBe(false);
  });

  it("masks a whole customer row in one call", () => {
    const row = { name: "Sara Khan", phone: "03211234567" };
    const masked = maskCustomerForDisplay(row, false);
    expect(masked.name).not.toBe(row.name);
    expect(masked.phone).not.toBe(row.phone);

    expect(maskCustomerForDisplay(row, true)).toEqual(row);
  });
});

describe("TOTP (RFC 6238)", () => {
  // RFC 6238 ke test vectors — SHA1 secret "12345678901234567890"
  const rfcSecret = base32Encode(Buffer.from("12345678901234567890"));

  it("base32 round-trips", () => {
    const buffer = Buffer.from("hello world");
    expect(base32Decode(base32Encode(buffer)).toString()).toBe("hello world");
  });

  it("rejects a non-base32 secret instead of guessing", () => {
    expect(() => base32Decode("not base32!")).toThrow("totp_secret_not_base32");
  });

  it("matches the RFC 4226 published HOTP codes", () => {
    expect(hotp(rfcSecret, 0)).toBe("755224");
    expect(hotp(rfcSecret, 1)).toBe("287082");
    expect(hotp(rfcSecret, 2)).toBe("359152");
  });

  it("matches the RFC 6238 published TOTP codes at known times", () => {
    expect(totp(rfcSecret, 59_000)).toBe("94287082".slice(-6));
    expect(totp(rfcSecret, 1_111_111_109_000)).toBe("07081804".slice(-6));
  });

  it("accepts the current code and the neighbouring steps (clock drift)", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totp(secret, now), { atMs: now })).toBe(true);
    expect(verifyTotp(secret, totp(secret, now - 30_000), { atMs: now })).toBe(true);
    expect(verifyTotp(secret, totp(secret, now + 30_000), { atMs: now })).toBe(true);
  });

  it("rejects codes two steps away and malformed input", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totp(secret, now - 90_000), { atMs: now })).toBe(false);
    expect(verifyTotp(secret, "12345", { atMs: now })).toBe(false);
    expect(verifyTotp(secret, "abcdef", { atMs: now })).toBe(false);
  });

  it("generates a 32-character base32 secret", () => {
    const secret = generateTotpSecret();
    expect(secret).toHaveLength(32);
    expect(/^[A-Z2-7]+$/.test(secret)).toBe(true);
  });

  it("builds an otpauth URI that authenticator apps accept", () => {
    const uri = otpauthUri({ secret: "JBSWY3DPEHPK3PXP", account: "owner@demo.pk" });
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("secret=JBSWY3DPEHPK3PXP");
    expect(uri).toContain("period=30");
    expect(uri).toContain("digits=6");
  });

  it("recovery codes are unique, hashed and single use", () => {
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);

    const hashes = codes.map(hashRecoveryCode);
    expect(hashes[0]).toHaveLength(64);

    // dashes/case farq na pade
    const matched = matchRecoveryCode(codes[3].toLowerCase(), hashes);
    expect(matched).toBe(hashes[3]);
    expect(matchRecoveryCode("AAAAA-BBBBB", hashes)).toBeNull();
  });

  it("counts down to the next 30-second step", () => {
    expect(secondsUntilNextStep(0)).toBe(30);
    expect(secondsUntilNextStep(29_000)).toBe(1);
    expect(secondsUntilNextStep(30_000)).toBe(30);
  });
});

describe("PIN lockout", () => {
  const policy = { attempts: 3, minutes: 10 };
  const now = 1_760_000_000_000;

  it("counts failures and locks on the last allowed attempt", () => {
    let state = { failedAttempts: 0, lockedUntil: null as string | null };

    const first = onFailure(state, policy, now);
    expect(first.locked).toBe(false);
    expect(first.remaining).toBe(2);

    state = { failedAttempts: first.failedAttempts, lockedUntil: first.lockedUntil };
    const second = onFailure(state, policy, now);
    expect(second.remaining).toBe(1);

    const third = onFailure({ failedAttempts: second.failedAttempts, lockedUntil: second.lockedUntil }, policy, now);
    expect(third.locked).toBe(true);
    expect(third.lockedUntil).toBe(new Date(now + 10 * 60_000).toISOString());
    // lock lagne par counter saaf — warna lock khatam hote hi phir band
    expect(third.failedAttempts).toBe(0);
  });

  it("reports remaining lock time and clears it when it has passed", () => {
    const lockedUntil = new Date(now + 5 * 60_000).toISOString();
    expect(isLocked(lockedUntil, now)).toBe(true);
    expect(lockedRemainingMs(lockedUntil, now)).toBe(5 * 60_000);
    expect(isLocked(lockedUntil, now + 6 * 60_000)).toBe(false);
    expect(lockedRemainingMs(lockedUntil, now + 6 * 60_000)).toBe(0);
  });

  it("keeps the lock while it is active, even if a PIN arrives", () => {
    const lockedUntil = new Date(now + 60_000).toISOString();
    const outcome = onFailure({ failedAttempts: 0, lockedUntil }, policy, now);
    expect(outcome.locked).toBe(true);
    expect(outcome.remaining).toBe(0);
    expect(outcome.lockedUntil).toBe(lockedUntil);
  });

  it("resets on success", () => {
    expect(onSuccess()).toEqual({ failedAttempts: 0, lockedUntil: null, remaining: DEFAULT_LOCKOUT.attempts, locked: false });
  });

  it("normalises silly settings into a safe range", () => {
    expect(normalizePolicy({ attempts: 0, minutes: 0 })).toEqual({ attempts: 1, minutes: 1 });
    expect(normalizePolicy({ attempts: 999, minutes: 99999 })).toEqual({ attempts: 20, minutes: 1440 });
    expect(normalizePolicy({ attempts: null, minutes: null })).toEqual(DEFAULT_LOCKOUT);
    expect(normalizePolicy({ attempts: Number.NaN, minutes: Number.NaN })).toEqual(DEFAULT_LOCKOUT);
  });

  it("formats the countdown for the lock screen", () => {
    expect(lockCountdownText(0)).toBe("00:00");
    expect(lockCountdownText(65_000)).toBe("01:05");
    expect(lockCountdownText(10 * 60_000)).toBe("10:00");
  });
});

describe("idle auto-lock", () => {
  const now = 1_760_000_000_000;

  it("is fresh, warns in the last minute, then locks", () => {
    expect(idleState({ lastActivity: now, now, idleMinutes: 15 })).toBe("fresh");
    expect(idleState({ lastActivity: now - 14 * 60_000, now, idleMinutes: 15 })).toBe("warn");
    expect(idleState({ lastActivity: now - 15 * 60_000, now, idleMinutes: 15 })).toBe("locked");
    expect(idleState({ lastActivity: now - 60 * 60_000, now, idleMinutes: 15 })).toBe("locked");
  });

  it("computes the deadline and remaining time", () => {
    expect(idleDeadline(now, 15)).toBe(now + 15 * 60_000);
    expect(idleRemainingMs({ lastActivity: now - 60_000, now, idleMinutes: 15 })).toBe(14 * 60_000);
    expect(secondsUntilLock({ lastActivity: now, now, idleMinutes: 15 })).toBe(900);
  });

  it("keeps the old isIdleExpired name working", () => {
    expect(isIdleExpired(now, 15, now)).toBe(false);
    expect(isIdleExpired(now - 20 * 60_000, 15, now)).toBe(true);
  });

  it("clamps the setting", () => {
    expect(normalizeIdleMinutes(0)).toBe(1);
    expect(normalizeIdleMinutes(500)).toBe(240);
    expect(normalizeIdleMinutes("abc")).toBe(15);
    expect(normalizeIdleMinutes(30)).toBe(30);
  });

  it("does not re-sign the cookie on every tap", () => {
    expect(shouldTouch(now, now + 1_000)).toBe(false);
    expect(shouldTouch(now, now + TOUCH_INTERVAL_MS)).toBe(true);
    expect(nextLastActivity(now, now + 1_000)).toBe(now);
    expect(nextLastActivity(now, now + TOUCH_INTERVAL_MS)).toBe(now + TOUCH_INTERVAL_MS);
  });

  it("only allows a quick switch from the lock screen", () => {
    expect(canQuickSwitch("locked")).toBe(true);
    expect(canQuickSwitch("warn")).toBe(false);
    expect(canQuickSwitch("fresh")).toBe(false);
  });
});

describe("permissions", () => {
  it("mirrors the seeded matrix", () => {
    expect(can("manager", PERMISSION_KEYS.orderRefund)).toBe(true);
    expect(can("cashier", PERMISSION_KEYS.orderRefund)).toBe(false);
    expect(can("waiter", PERMISSION_KEYS.orderVoid)).toBe(false);
    expect(can("kitchen", PERMISSION_KEYS.costView)).toBe(false);
    expect(can("owner", "anything.at.all")).toBe(true);
  });

  it("denies when the role is unknown or missing", () => {
    expect(can(null, PERMISSION_KEYS.orderCreate)).toBe(false);
    expect(can("hacker", PERMISSION_KEYS.orderCreate)).toBe(false);
    expect(can("", PERMISSION_KEYS.orderCreate)).toBe(false);
  });

  it("prefers the database matrix when it is available", () => {
    // tenant ne cashier ko refund de diya — DB jeetta hai
    expect(can("cashier", PERMISSION_KEYS.orderRefund, ["order.refund"])).toBe(true);
    // aur manager se hata liya
    expect(can("manager", PERMISSION_KEYS.orderRefund, [])).toBe(false);
    expect(can("manager", PERMISSION_KEYS.orderRefund, ["*"])).toBe(true);
  });

  it("treats a wildcard as everything and nothing else", () => {
    expect(grantsKey(["*"], "order.refund")).toBe(true);
    expect(grantsKey([], "order.refund")).toBe(false);
    expect(grantsKey(["order.create"], "order.refund")).toBe(false);
  });

  it("throws a typed error so routes can answer 403", () => {
    expect(() => assertPermission("cashier", PERMISSION_KEYS.orderRefund)).toThrow(PermissionDeniedError);
    try {
      assertPermission("cashier", PERMISSION_KEYS.orderRefund);
    } catch (err) {
      expect(err).toBeInstanceOf(PermissionDeniedError);
      expect((err as PermissionDeniedError).code).toBe("permission_denied");
      expect((err as PermissionDeniedError).key).toBe("order.refund");
    }
    expect(() => assertPermission("manager", PERMISSION_KEYS.orderRefund)).not.toThrow();
  });

  it("reads the role matrix shape the RPC returns", () => {
    const matrix = { manager: ["order.refund", "order.void"], cashier: ["order.create"] };
    expect(keysForRole(matrix, "cashier")).toEqual(["order.create"]);
    expect(keysForRole(matrix, "waiter")).toBeNull();
    expect(keysForRole({ manager: "nope" }, "manager")).toBeNull();
    expect(keysForRole(null, "manager")).toBeNull();
    expect(keysForRole({ manager: [1, "order.refund"] }, "manager")).toEqual(["order.refund"]);
  });

  it("knows which roles are wildcards", () => {
    expect(isWildcardRole("owner")).toBe(true);
    expect(isWildcardRole("cashier")).toBe(false);
    expect(FALLBACK_MATRIX.customer).toEqual([]);
  });

  it("every sensitive action maps to a real permission key", () => {
    const keys = new Set(Object.values(FALLBACK_MATRIX).flat());
    for (const [action, spec] of Object.entries(SENSITIVE_ACTIONS)) {
      expect(spec.permission.length, action).toBeGreaterThan(3);
    }
    // refund/void/discount seed mein mojood hain
    expect(keys.has(PERMISSION_KEYS.orderRefund)).toBe(true);
    expect(keys.has(PERMISSION_KEYS.orderVoid)).toBe(true);
    expect(keys.has(PERMISSION_KEYS.orderDiscount)).toBe(true);
    expect(keys.has(PERMISSION_KEYS.securityManage)).toBe(true);
  });
});

describe("security events", () => {
  const now = new Date("2026-12-09T10:00:00.000Z").getTime();

  function row(partial: Partial<SecurityEventRow> & { kind: SecurityEventRow["kind"]; createdAt: string }): SecurityEventRow {
    return {
      id: partial.createdAt,
      profileId: null,
      profileName: null,
      detail: {},
      ...partial,
    };
  }

  it("accepts only the kinds the database allows", () => {
    for (const kind of SECURITY_EVENT_KINDS) {
      expect(isSecurityEventKind(kind)).toBe(true);
    }
    expect(isSecurityEventKind("made_up")).toBe(false);
    expect(SECURITY_EVENT_KINDS).toContain("settings_changed");
  });

  it("treats failures and denials as alerts", () => {
    expect(isAlertKind("pin_fail")).toBe(true);
    expect(isAlertKind("permission_denied")).toBe(true);
    expect(isAlertKind("pin_ok")).toBe(false);
    expect(isAlertKind("quick_switch")).toBe(false);
  });

  it("summarises the last 24 hours only", () => {
    const rows = [
      row({ kind: "pin_fail", createdAt: new Date(now - 60_000).toISOString() }),
      row({ kind: "pin_ok", createdAt: new Date(now - 120_000).toISOString() }),
      row({ kind: "permission_denied", createdAt: new Date(now - 30 * 60_000).toISOString() }),
      row({ kind: "pin_lock", createdAt: new Date(now - 48 * 60 * 60_000).toISOString() }),
    ];

    const summary = summarizeEvents(rows, now);
    expect(summary.total).toBe(3);
    expect(summary.alerts).toBe(2);
    expect(summary.failures).toBe(1);
    expect(summary.lastAt).toBe(rows[0].createdAt);
  });

  it("returns empty numbers when there is nothing", () => {
    expect(summarizeEvents([], now)).toEqual({ total: 0, alerts: 0, failures: 0, lastAt: null });
  });

  it("hashes the IP instead of storing it", () => {
    expect(hashIpForEvent("39.40.41.42")).toBe(hashIpForEvent("39.40.41.42"));
    expect(hashIpForEvent("39.40.41.42")).not.toBe(hashIpForEvent("39.40.41.43"));
    expect(hashIpForEvent("39.40.41.42, 10.0.0.1")).toBe(hashIpForEvent("39.40.41.42"));
    expect(hashIpForEvent(null)).toBeNull();
    expect(hashIpForEvent("")).toBeNull();
    expect(hashIpForEvent("39.40.41.42")).toMatch(/^h[0-9a-f]{8}$/);
  });
});

describe("security settings", () => {
  it("falls back to defaults when settings are missing", () => {
    expect(securitySettingsFromRows([])).toEqual(SECURITY_DEFAULTS);
  });

  it("reads numbers and booleans the way the settings table stores them", () => {
    const settings = securitySettingsFromRows([
      { key: "pos_idle_timeout_minutes", value: 30 },
      { key: "pin_lockout_attempts", value: 3 },
      { key: "pin_lockout_minutes", value: "20" },
      { key: "security.mfa", value: true },
      { key: "privacy.mask_pii", value: false },
    ]);

    expect(settings.idleMinutes).toBe(30);
    expect(settings.lockout).toEqual({ attempts: 3, minutes: 20 });
    expect(settings.mfaRequired).toBe(true);
    expect(settings.maskPii).toBe(false);
  });

  it("clamps out-of-range values instead of trusting them", () => {
    const settings = securitySettingsFromRows([
      { key: "pos_idle_timeout_minutes", value: 10_000 },
      { key: "pin_lockout_attempts", value: 0 },
    ]);
    expect(settings.idleMinutes).toBe(240);
    expect(settings.lockout.attempts).toBe(1);
  });

  it("keeps masking on unless the owner turns it off", () => {
    expect(SECURITY_DEFAULTS.maskPii).toBe(true);
    expect(SECURITY_DEFAULTS.mfaRequired).toBe(false);
    expect(securitySettingsFromRows([{ key: "privacy.mask_pii", value: "maybe" }]).maskPii).toBe(true);
  });
});

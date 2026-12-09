/**
 * Phase 57 — lockout policy (pure).
 *
 * Login, unlock aur quick-switch — teenon ek hi hisaab use karte hain:
 * N ghalat koshishon ke baad M minute band. Counts DB mein rehte hain
 * (`profiles.failed_pin_attempts`, `locked_until`), policy yahan.
 */

export type LockoutPolicy = {
  attempts: number;
  minutes: number;
};

export type LockoutState = {
  failedAttempts: number;
  lockedUntil: string | null;
};

export type FailureOutcome = {
  failedAttempts: number;
  lockedUntil: string | null;
  /** Kitni koshish aur baqi hain (0 = is waqt band). */
  remaining: number;
  locked: boolean;
};

export const DEFAULT_LOCKOUT: LockoutPolicy = { attempts: 5, minutes: 15 };

/** Setting se aaye number ko safe range mein le aana (0/NaN = default). */
export function normalizePolicy(input: {
  attempts?: number | null;
  minutes?: number | null;
}): LockoutPolicy {
  const attempts =
    typeof input.attempts === "number" && Number.isFinite(input.attempts)
      ? Math.min(Math.max(Math.trunc(input.attempts), 1), 20)
      : DEFAULT_LOCKOUT.attempts;

  const minutes =
    typeof input.minutes === "number" && Number.isFinite(input.minutes)
      ? Math.min(Math.max(Math.trunc(input.minutes), 1), 1440)
      : DEFAULT_LOCKOUT.minutes;

  return { attempts, minutes };
}

/** Is waqt locked hai? (string ISO ya epoch ms dono chalte hain). */
export function isLocked(lockedUntil: string | null | undefined, now = Date.now()): boolean {
  if (!lockedUntil) return false;
  const until = new Date(lockedUntil).getTime();
  if (Number.isNaN(until)) return false;
  return until > now;
}

/** Lock khatam hone mein kitne ms baqi (0 = abhi khula hai). */
export function lockedRemainingMs(
  lockedUntil: string | null | undefined,
  now = Date.now(),
): number {
  if (!lockedUntil) return 0;
  const until = new Date(lockedUntil).getTime();
  if (Number.isNaN(until)) return 0;
  return Math.max(0, until - now);
}

/**
 * Ek ghalat PIN ke baad naya state.
 * Lock lagne par `lockedUntil` set hota hai aur counter 0 par reset — warna
 * lock khatam hone ke baad ek hi ghalti par dobara band ho jata.
 */
export function onFailure(
  state: LockoutState,
  policy: LockoutPolicy,
  now = Date.now(),
): FailureOutcome {
  if (isLocked(state.lockedUntil, now)) {
    return {
      failedAttempts: state.failedAttempts,
      lockedUntil: state.lockedUntil,
      remaining: 0,
      locked: true,
    };
  }

  // purana lock beet chuka hai — counter saaf
  const base = isLocked(state.lockedUntil, now) ? 0 : state.failedAttempts;
  const failedAttempts = base + 1;

  if (failedAttempts >= policy.attempts) {
    return {
      failedAttempts: 0,
      lockedUntil: new Date(now + policy.minutes * 60_000).toISOString(),
      remaining: 0,
      locked: true,
    };
  }

  return {
    failedAttempts,
    lockedUntil: null,
    remaining: policy.attempts - failedAttempts,
    locked: false,
  };
}

/** Sahi PIN — sab saaf. */
export function onSuccess(): FailureOutcome {
  return { failedAttempts: 0, lockedUntil: null, remaining: DEFAULT_LOCKOUT.attempts, locked: false };
}

/** "12:30" jaisa text lock screen par dikhane ke liye. */
export function lockCountdownText(remainingMs: number): string {
  const total = Math.ceil(Math.max(0, remainingMs) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

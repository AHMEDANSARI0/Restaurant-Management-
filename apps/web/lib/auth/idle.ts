/**
 * Phase 57 — idle auto-lock.
 *
 * Masla jo tha: `lib/session.ts` mein `isIdleExpired` likha hua tha magar kahin
 * call hi nahi hota tha — yani POS din bhar khula rehta tha aur agla banda
 * pichle bande ke naam par bikri kar sakta tha. Ab ye pure helper asli faisla
 * deta hai, aur UI/servers dono isi ko follow karte hain.
 *
 * Teen halatein:
 *   fresh  — kaam karte raho
 *   warn   — "jaldi lock ho jayega" (60 second warning)
 *   locked — PIN dobara
 */

export type IdleState = "fresh" | "warn" | "locked";

export type IdleInput = {
  /** Session ke andar aakhri activity (epoch ms). */
  lastActivity: number;
  /** Server ka ab (epoch ms) — tests ise fix kar sakte hain. */
  now: number;
  /** Setting: `pos_idle_timeout_minutes`. */
  idleMinutes: number;
  /** Kitne ms pehle warning shuru ho (default 60s). */
  warnMs?: number;
};

export const DEFAULT_IDLE_MINUTES = 15;
export const DEFAULT_WARN_MS = 60_000;

export function normalizeIdleMinutes(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_IDLE_MINUTES;
  return Math.min(Math.max(Math.trunc(n), 1), 240);
}

export function idleTimeoutMs(idleMinutes: number): number {
  return normalizeIdleMinutes(idleMinutes) * 60_000;
}

/** Kab lock hona hai (epoch ms). */
export function idleDeadline(lastActivity: number, idleMinutes: number): number {
  return lastActivity + idleTimeoutMs(idleMinutes);
}

export function idleRemainingMs(input: IdleInput): number {
  return Math.max(0, idleDeadline(input.lastActivity, input.idleMinutes) - input.now);
}

export function idleState(input: IdleInput): IdleState {
  const remaining = idleRemainingMs(input);
  if (remaining <= 0) return "locked";
  const warnMs = input.warnMs ?? DEFAULT_WARN_MS;
  return remaining <= warnMs ? "warn" : "fresh";
}

/** purana naam rakha gaya hai taake purani calls na tootein, magar ab `now` ke saath. */
export function isIdleExpired(
  lastActivity: number,
  idleMinutes: number,
  now = Date.now(),
): boolean {
  return idleState({ lastActivity, now, idleMinutes }) === "locked";
}

/**
 * Activity ko "touch" karna — magar har click par nahi.
 * Server cookie har 30 second se zyada refresh nahi karta (warna har tap par JWT
 * dobara sign ho aur network par bojh pade).
 */
export const TOUCH_INTERVAL_MS = 30_000;

export function shouldTouch(lastActivity: number, now: number): boolean {
  return now - lastActivity >= TOUCH_INTERVAL_MS;
}

/** Naya `lastActivity` — agar abhi touch ki zaroorat nahi to purana hi wapas. */
export function nextLastActivity(lastActivity: number, now: number): number {
  return shouldTouch(lastActivity, now) ? now : lastActivity;
}

/** Lock screen ke liye "kitni der mein" text — seconds. */
export function secondsUntilLock(input: IdleInput): number {
  return Math.ceil(idleRemainingMs(input) / 1000);
}

/**
 * Do shifts ke darmiyan: jab tak pehla banda lock na ho, doosra PIN usi screen se
 * switch nahi kar sakta (warna audit mein naam galat jata hai). Quick switch
 * sirf lock screen se hota hai.
 */
export function canQuickSwitch(state: IdleState): boolean {
  return state === "locked";
}

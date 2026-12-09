/**
 * Phase 56 — offline multi-device lock.
 *
 * Server par draft ka lock hota hai (row_version + lock). Internet chala jaye to
 * server se pooch nahi sakte. Is liye har device ek **lease** rakhta hai jo
 * 90 second mein khud khatam ho jati hai; jeevit device har 30 second par
 * heartbeat deta hai. Do qaid:
 *
 *   1. Koi bhi device doosre ki zinda lease nahi le sakta (warna do waiter ek hi
 *      cart par kaam karenge aur ek ka kaam gum hoga).
 *   2. Lease khatam ho chuki ho to koi bhi le sakta hai — magar UI batata hai
 *      ke "purana device offline tha", taake insaan ko pata rahe.
 */

export type DeviceLock = {
  draftId: string;
  deviceId: string;
  holderName: string;
  claimedAt: number;
  heartbeatAt: number;
  expiresAt: number;
};

export const LEASE_MS = 90_000;
export const HEARTBEAT_MS = 30_000;

export function claimLock(input: {
  draftId: string;
  deviceId: string;
  holderName: string;
  now: number;
}): DeviceLock {
  return {
    draftId: input.draftId,
    deviceId: input.deviceId,
    holderName: input.holderName,
    claimedAt: input.now,
    heartbeatAt: input.now,
    expiresAt: input.now + LEASE_MS,
  };
}

export function isExpired(lock: DeviceLock, now: number): boolean {
  return lock.expiresAt <= now;
}

export function heartbeat(lock: DeviceLock, now: number): DeviceLock {
  return { ...lock, heartbeatAt: now, expiresAt: now + LEASE_MS };
}

/** Heartbeat ki zaroorat hai? (har 30s) */
export function needsHeartbeat(lock: DeviceLock, now: number): boolean {
  return now - lock.heartbeatAt >= HEARTBEAT_MS && !isExpired(lock, now);
}

export type ClaimVerdict = "mine" | "free" | "other_online" | "other_stale";

/** UI isi se batta hai: "main hi rakhoon", "kisi aur ke paas hai", ya "le sakta hoon". */
export function claimVerdict(lock: DeviceLock | null, deviceId: string, now: number): ClaimVerdict {
  if (!lock) return "free";
  if (lock.deviceId === deviceId) return "mine";
  return isExpired(lock, now) ? "other_stale" : "other_online";
}

export function canClaim(lock: DeviceLock | null, deviceId: string, now: number): boolean {
  const verdict = claimVerdict(lock, deviceId, now);
  return verdict === "free" || verdict === "mine" || verdict === "other_stale";
}

/** Lease lene ke baad UI ko batana ho to: kis wajah se li. */
export function takeoverReason(lock: DeviceLock | null, deviceId: string, now: number): string {
  const verdict = claimVerdict(lock, deviceId, now);
  if (verdict === "other_stale" && lock) {
    return `stale_lease:${lock.holderName}`;
  }
  if (verdict === "mine") return "mine";
  return "free";
}

/** Kitna waqt bacha hai (ms) — 0 matlab khatam. */
export function remainingMs(lock: DeviceLock, now: number): number {
  return Math.max(0, lock.expiresAt - now);
}

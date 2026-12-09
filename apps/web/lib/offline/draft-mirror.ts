import type { DraftLine } from "@/lib/pos/draft-state";

/**
 * Phase 56 — cart ka IndexedDB mirror.
 *
 * Server draft ke sath ek local copy bhi rehti hai. Faida:
 *   - bijli/refresh/phone band — cart wapas mil jata hai
 *   - poora offline din — cart server par nahi jata, magar zaya bhi nahi hota
 *
 * Faisla yahan hota hai (pure): purana mirror chhod do, ya wapas uthao?
 * Rule: sirf apne device ka mirrors, sirf ek din tak, aur khaali cart wapas nahi aata.
 */

export type MirrorSnapshot = {
  tenantId: string;
  deviceId: string;
  draftId: string | null;
  orderType: "dine_in" | "takeaway" | "delivery" | "pickup";
  tableLabel: string | null;
  lines: DraftLine[];
  rowVersion: number;
  savedAt: number;
};

export const MIRROR_MAX_AGE_MS = 24 * 60 * 60_000;

export function mirrorKey(tenantId: string, deviceId: string): string {
  return `${tenantId}:${deviceId}`;
}

export function activeLineCount(snapshot: MirrorSnapshot): number {
  return snapshot.lines.filter((line) => line.status === "active").length;
}

export function mirrorIsStale(snapshot: MirrorSnapshot, now: number, maxAgeMs = MIRROR_MAX_AGE_MS): boolean {
  return now - snapshot.savedAt > maxAgeMs;
}

export type RestoreVerdict = {
  restore: boolean;
  /** "empty" | "other_device" | "stale" | "ok" */
  reason: "empty" | "other_device" | "stale" | "ok";
  lines: DraftLine[];
};

/** Wapas uthana chahiye ya nahi — aur kyun. */
export function restoreVerdict(
  snapshot: MirrorSnapshot | null,
  options: { deviceId: string; now: number; maxAgeMs?: number },
): RestoreVerdict {
  if (!snapshot) return { restore: false, reason: "empty", lines: [] };
  if (snapshot.deviceId !== options.deviceId) return { restore: false, reason: "other_device", lines: [] };
  if (activeLineCount(snapshot) === 0) return { restore: false, reason: "empty", lines: [] };
  if (mirrorIsStale(snapshot, options.now, options.maxAgeMs)) {
    return { restore: false, reason: "stale", lines: [] };
  }
  return { restore: true, reason: "ok", lines: snapshot.lines };
}

/**
 * Mirror save karna chahiye? — khaali cart save nahi karte (warna purana cart
 * dobara ubalta hai), aur wahi content dobara likhne ki zaroorat nahi.
 */
export function shouldSaveMirror(
  previous: MirrorSnapshot | null,
  next: { lines: readonly DraftLine[]; rowVersion: number },
): boolean {
  if (next.lines.filter((line) => line.status === "active").length === 0) return false;
  if (!previous) return true;
  if (previous.rowVersion !== next.rowVersion) return true;
  return JSON.stringify(previous.lines) !== JSON.stringify(next.lines);
}

export function mirrorSummary(snapshot: MirrorSnapshot | null, now: number): {
  lines: number;
  ageMinutes: number;
  stale: boolean;
} {
  if (!snapshot) return { lines: 0, ageMinutes: 0, stale: true };
  return {
    lines: activeLineCount(snapshot),
    ageMinutes: Math.max(0, Math.round((now - snapshot.savedAt) / 60_000)),
    stale: mirrorIsStale(snapshot, now),
  };
}

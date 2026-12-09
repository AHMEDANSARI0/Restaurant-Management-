/**
 * Phase 53 (M4) — ticket ka waqt: kitni der, kitna late, kis ko pehle.
 */

export type Urgency = "fresh" | "warn" | "late" | "critical";

export function ticketAgeMinutes(createdAt: string, now: Date): number {
  const start = new Date(createdAt).getTime();
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.floor((now.getTime() - start) / 60_000));
}

/**
 * lateAfterMinutes = owner ki setting (spec: late alerts). 60% par peela, 100% par laal,
 * 200% par gehra laal — kitchen ko foran pata chale.
 */
export function urgency(minutes: number, lateAfterMinutes: number): Urgency {
  if (lateAfterMinutes <= 0) return "fresh";
  if (minutes >= lateAfterMinutes * 2) return "critical";
  if (minutes >= lateAfterMinutes) return "late";
  if (minutes >= lateAfterMinutes * 0.6) return "warn";
  return "fresh";
}

export const URGENCY_RANK: Record<Urgency, number> = { critical: 3, late: 2, warn: 1, fresh: 0 };

export type SortableTicket = {
  createdAt: string;
  priority?: boolean;
  status?: string;
};

/** Rush pehle, phir jo sab se purana — kitchen isi tarteeb se kaam karti hai. */
export function sortTickets<T extends SortableTicket>(tickets: readonly T[]): T[] {
  return [...tickets].sort((a, b) => {
    if (Boolean(a.priority) !== Boolean(b.priority)) return a.priority ? -1 : 1;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

export function lateCount(
  tickets: readonly { createdAt: string }[],
  now: Date,
  lateAfterMinutes: number,
): number {
  return tickets.filter(
    (ticket) => urgency(ticketAgeMinutes(ticket.createdAt, now), lateAfterMinutes) !== "fresh",
  ).length;
}

/** Naye ticket ki aawaz: pichli dafa se zyada tickets aaye to beep. */
export function shouldChime(previousIds: readonly string[], currentIds: readonly string[]): boolean {
  const known = new Set(previousIds);
  return currentIds.some((id) => !known.has(id));
}

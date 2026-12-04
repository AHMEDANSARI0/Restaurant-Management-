export const RESERVATION_STATUSES = ["booked", "seated", "completed", "no_show", "cancelled"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const WAITLIST_STATUSES = ["waiting", "called", "seated", "left", "cancelled"] as const;
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number];

export const RESERVATION_SOURCES = ["staff", "phone", "web", "walk_in"] as const;
export type ReservationSource = (typeof RESERVATION_SOURCES)[number];

const RESERVATION_NEXT: Record<ReservationStatus, ReservationStatus[]> = {
  booked: ["seated", "no_show", "cancelled"],
  seated: ["completed", "cancelled"],
  completed: [],
  no_show: [],
  cancelled: [],
};

const WAITLIST_NEXT: Record<WaitlistStatus, WaitlistStatus[]> = {
  waiting: ["called", "seated", "left", "cancelled"],
  called: ["seated", "left", "cancelled"],
  seated: [],
  left: [],
  cancelled: [],
};

export function isReservationStatus(value: unknown): value is ReservationStatus {
  return typeof value === "string" && (RESERVATION_STATUSES as readonly string[]).includes(value);
}

export function isWaitlistStatus(value: unknown): value is WaitlistStatus {
  return typeof value === "string" && (WAITLIST_STATUSES as readonly string[]).includes(value);
}

export function canReservationMove(from: ReservationStatus, to: ReservationStatus): boolean {
  return from === to || RESERVATION_NEXT[from].includes(to);
}

export function canWaitlistMove(from: WaitlistStatus, to: WaitlistStatus): boolean {
  return from === to || WAITLIST_NEXT[from].includes(to);
}

export function reservationLabelKey(status: ReservationStatus): string {
  switch (status) {
    case "booked":
      return "Booked";
    case "seated":
      return "Seated";
    case "completed":
      return "Completed";
    case "no_show":
      return "No show";
    default:
      return "Cancelled";
  }
}

export function waitlistLabelKey(status: WaitlistStatus): string {
  switch (status) {
    case "waiting":
      return "Waiting";
    case "called":
      return "Called";
    case "seated":
      return "Seated";
    case "left":
      return "Left";
    default:
      return "Cancelled";
  }
}

export type Slot = { start: string; minutes: number };

export function slotEnd(slot: Slot): Date {
  return new Date(new Date(slot.start).getTime() + slot.minutes * 60_000);
}

export function overlaps(a: Slot, b: Slot): boolean {
  const aStart = new Date(a.start).getTime();
  const aEnd = slotEnd(a).getTime();
  const bStart = new Date(b.start).getTime();
  const bEnd = slotEnd(b).getTime();

  if ([aStart, aEnd, bStart, bEnd].some((value) => Number.isNaN(value))) return false;
  return aStart < bEnd && bStart < aEnd;
}

export function minutesUntil(reservedFor: string, now: Date = new Date()): number {
  const start = new Date(reservedFor).getTime();
  if (Number.isNaN(start)) return 0;
  return Math.round((start - now.getTime()) / 60_000);
}

export type ReservationLike = {
  status: ReservationStatus;
  reservedFor: string;
  durationMinutes: number;
};

/** Waqt guzar gaya, mehman nahi aaya, grace bhi nikal gaya. */
export function isNoShowDue(reservation: ReservationLike, graceMinutes: number, now: Date = new Date()): boolean {
  if (reservation.status !== "booked") return false;
  const grace = Math.max(0, Math.trunc(graceMinutes));
  return minutesUntil(reservation.reservedFor, now) <= -grace;
}

export function isUpcoming(reservation: ReservationLike, withinMinutes: number, now: Date = new Date()): boolean {
  if (reservation.status !== "booked") return false;
  const until = minutesUntil(reservation.reservedFor, now);
  return until >= 0 && until <= Math.max(0, Math.trunc(withinMinutes));
}

export function sortByTime<T extends { reservedFor: string }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) => new Date(a.reservedFor).getTime() - new Date(b.reservedFor).getTime(),
  );
}

export type PartySummary = { count: number; guests: number; seated: number; noShow: number };

export function summarizeReservations(
  rows: { status: ReservationStatus; partySize: number }[],
): PartySummary {
  const live = rows.filter((row) => row.status !== "cancelled");
  return {
    count: live.length,
    guests: live.reduce((sum, row) => sum + row.partySize, 0),
    seated: live.filter((row) => row.status === "seated").length,
    noShow: live.filter((row) => row.status === "no_show").length,
  };
}

/**
 * Waiting list ka andaza: jitne log khare hain aur kitni tables khali hain.
 * Ye sirf andaza hai — asli faisla staff karta hai.
 */
export function quoteWaitMinutes(options: {
  waitingParties: number;
  freeTables: number;
  averageTurnMinutes: number;
  defaultQuote: number;
}): number {
  const free = Math.max(0, Math.trunc(options.freeTables));
  const waiting = Math.max(0, Math.trunc(options.waitingParties));
  const turn = Math.max(5, Math.trunc(options.averageTurnMinutes));

  if (free > 0 && waiting <= free) return 0;
  const ahead = Math.max(0, waiting - free);
  const quote = Math.ceil((ahead * turn) / Math.max(1, free || 1));

  return Math.min(240, Math.max(0, quote || options.defaultQuote));
}

export function waitlistPosition(status: WaitlistStatus, index: number): number | null {
  if (status !== "waiting" && status !== "called") return null;
  return Math.max(1, index + 1);
}

export function reservationLink(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/$/, "")}/r/${token}`;
}

export function partyText(partySize: number): string {
  return `${partySize} ${partySize === 1 ? "guest" : "guests"}`;
}

export function timeText(iso: string, timeZone = "Asia/Karachi"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Phase 37 — delivery ka safar (rider tracking).
 *
 * Ahem qawaid:
 *   * Halat aik taraf chalti hai: assigned → picked → on_way → delivered (ya failed).
 *   * delivered/failed ke baad kuch nahi badalta — "wapas on_way" jaisa koi rasta nahi.
 *   * Rider ko login nahi: uska link token se khulta hai (guess nahi ho sakta).
 */

export const RUN_STATUSES = ["assigned", "picked", "on_way", "delivered", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Kis halat ke baad kya ho sakta hai. */
const NEXT: Record<RunStatus, RunStatus[]> = {
  assigned: ["picked", "failed"],
  picked: ["on_way", "delivered", "failed"],
  on_way: ["delivered", "failed"],
  delivered: [],
  failed: [],
};

export function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && (RUN_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return NEXT[from].includes(to);
}

export function allowedNext(from: RunStatus): RunStatus[] {
  return [...NEXT[from]];
}

export function isFinished(status: RunStatus): boolean {
  return status === "delivered" || status === "failed";
}

/** Agla qadam (rider ka bara button). */
export function nextStep(status: RunStatus): RunStatus | null {
  if (status === "assigned") return "picked";
  if (status === "picked" || status === "on_way") return "on_way" === status ? "delivered" : "on_way";
  return null;
}

/** Rider ke phone par dikhne wala label (tr() se guzarta hai). */
export function statusLabelKey(status: RunStatus): string {
  switch (status) {
    case "assigned":
      return "Rider assigned";
    case "picked":
      return "Picked up";
    case "on_way":
      return "On the way";
    case "delivered":
      return "Delivered";
    default:
      return "Failed";
  }
}

export type RunLike = {
  status: RunStatus;
  assignedAt: string;
  deliveredAt?: string | null;
  etaMinutes?: number | null;
};

/** "Kitni der aur" — minute, ghanta ya "der ho gayi". */
export function etaText(run: RunLike, now: Date = new Date()): string {
  if (run.status === "delivered") return "Delivered";
  if (run.status === "failed") return "Failed";

  const eta = run.etaMinutes ?? null;
  if (!eta) return "—";

  const started = new Date(run.assignedAt);
  if (Number.isNaN(started.getTime())) return `${eta} min`;

  const due = started.getTime() + eta * 60_000;
  const left = Math.round((due - now.getTime()) / 60_000);

  if (run.status === "on_way" && left <= 0) return "Late";
  return `${Math.max(0, left)} min`;
}

/**
 * Board par rider ke hisaab se kam: kitne chal rahe, kitne mukammal,
 * aur kis ne sab se zyada kiye.
 */
export type RiderRunRow = {
  riderId: string | null;
  riderName: string;
  status: RunStatus;
  assignedAt: string;
  deliveredAt?: string | null;
};

export type RiderLoad = {
  riderId: string | null;
  riderName: string;
  active: number;
  done: number;
  failed: number;
  /** Mukammal runs ka औsat waqt (minute) — koi mukammal na ho to null. */
  averageMinutes: number | null;
};

export function summarizeRiders(rows: RiderRunRow[]): RiderLoad[] {
  const map = new Map<string, RiderLoad & { minutes: number[] }>();

  for (const row of rows) {
    const key = row.riderId ?? "unassigned";
    const entry =
      map.get(key) ??
      { riderId: row.riderId, riderName: row.riderName || "—", active: 0, done: 0, failed: 0, averageMinutes: null, minutes: [] };

    if (isFinished(row.status)) {
      if (row.status === "delivered") {
        entry.done += 1;
        if (row.deliveredAt) {
          const minutes = Math.round(
            (new Date(row.deliveredAt).getTime() - new Date(row.assignedAt).getTime()) / 60_000,
          );
          if (Number.isFinite(minutes) && minutes >= 0) entry.minutes.push(minutes);
        }
      } else {
        entry.failed += 1;
      }
    } else {
      entry.active += 1;
    }

    map.set(key, entry);
  }

  return [...map.values()]
    .map(({ minutes, ...rest }) => ({
      ...rest,
      averageMinutes: minutes.length > 0 ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null,
    }))
    .sort((a, b) => b.active - a.active || b.done - a.done || a.riderName.localeCompare(b.riderName));
}

/** Rider ka link — jis phone par bhejein, wahi kholta hai. */
export function riderLink(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/$/, "")}/rider/${token}`;
}

/** Board par "kitni der pehle assign hua". */
export function ageText(assignedAt: string, now: Date = new Date()): string {
  const start = new Date(assignedAt).getTime();
  if (Number.isNaN(start)) return "—";

  const minutes = Math.max(0, Math.round((now.getTime() - start) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/** Token saaf shakl mein hai? (URL se aaya hua) */
export function isToken(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value);
}

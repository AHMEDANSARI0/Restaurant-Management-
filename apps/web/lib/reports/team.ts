/**
 * Phase 35 — "kaun kitna kaam karta hai" (waiter / cashier performance).
 *
 * Data wahi `orders` se: kis ne order banaya (`created_by`), kitna bika, kitni tip.
 * Yahan saara hisaab pure functions mein hai taake test ho sake — page sirf dikhata hai.
 */

/** Ek order ki chhoti shakl (DB row se). */
export type StaffOrderRow = {
  createdBy: string | null;
  totalMinor: number;
  tipMinor: number;
  status: string;
};

export type StaffStat = {
  profileId: string | null;
  name: string;
  orders: number;
  grossMinor: number;
  tipsMinor: number;
  /** Har order ka ausat (orders 0 ho to 0). */
  averageMinor: number;
  /** Voided orders alag — in ka paisa hisaab mein nahi. */
  voided: number;
};

const VOIDED = "voided";

/**
 * Rows ko bande ke hisaab se jama karein.
 * Voided order na ginti mein na paise mein (magar `voided` mein dikhta hai).
 */
export function summarizeStaff(
  rows: readonly StaffOrderRow[],
  names: Readonly<Record<string, string>> = {},
): StaffStat[] {
  const map = new Map<string, StaffStat>();

  for (const row of rows) {
    const key = row.createdBy ?? "unknown";
    const stat =
      map.get(key) ??
      ({
        profileId: row.createdBy,
        name: names[key] ?? (row.createdBy ? key.slice(0, 8) : "—"),
        orders: 0,
        grossMinor: 0,
        tipsMinor: 0,
        averageMinor: 0,
        voided: 0,
      } satisfies StaffStat);

    if (row.status === VOIDED) {
      stat.voided += 1;
    } else {
      stat.orders += 1;
      stat.grossMinor += row.totalMinor;
      stat.tipsMinor += row.tipMinor;
    }

    map.set(key, stat);
  }

  return [...map.values()]
    .map((stat) => ({
      ...stat,
      averageMinor: stat.orders === 0 ? 0 : Math.round(stat.grossMinor / stat.orders),
    }))
    .sort((a, b) => b.grossMinor - a.grossMinor || b.orders - a.orders);
}

/** Sab ka jorh — footer row. */
export function staffTotals(stats: readonly StaffStat[]): {
  orders: number;
  grossMinor: number;
  tipsMinor: number;
  voided: number;
} {
  return stats.reduce(
    (sum, stat) => ({
      orders: sum.orders + stat.orders,
      grossMinor: sum.grossMinor + stat.grossMinor,
      tipsMinor: sum.tipsMinor + stat.tipsMinor,
      voided: sum.voided + stat.voided,
    }),
    { orders: 0, grossMinor: 0, tipsMinor: 0, voided: 0 },
  );
}

/** Tip kis bande ko gayi — percentage ke saath (gross 0 ho to 0). */
export function tipRateBps(stat: Pick<StaffStat, "grossMinor" | "tipsMinor">): number {
  if (stat.grossMinor <= 0) return 0;
  return Math.round((stat.tipsMinor / stat.grossMinor) * 10_000);
}

/**
 * Phase 58 — fraud / anomaly alerts (pure).
 *
 * Ye "AI" nahi hai — seedha hisaab hai jo cashier/manager ki aadat pakadta hai:
 *   - din mein voids bohat zyada (khana bana kar phenkna? ya bill kaat kar cash)
 *   - refunds bina wajah / baar baar usi cashier se
 *   - discount (manual) sale ke hisaab se zyada
 *   - drawer ka hisaab ghalat (kam/zyada cash)
 *   - no-sale drawer opens ki barsi
 *   - din ke aakhri ghante mein bikri ka girna (chori ka aam pattern)
 *
 * Har detector apna `severity` deta hai aur **wajah** likhta hai, taake owner ko
 * "kya dekhein" pata ho. Data server se aata hai (routes), hijack nahi hota.
 */

export type Severity = "low" | "medium" | "high";

export type AnomalyKind =
  | "voids_spike"
  | "refunds_spike"
  | "discount_heavy"
  | "drawer_variance"
  | "no_sale_drawer"
  | "offline_burst"
  | "late_night_drop";

export type Anomaly = {
  kind: AnomalyKind;
  severity: Severity;
  /** 0–100 — kitni pakki baat hai (screen par bar). */
  score: number;
  title: string;
  detail: string;
  /** Kis banday ka case (agar maloom). */
  profileId: string | null;
  /** Screens par jaane ke liye numbers (UI Roman-Urdu text nahi banati). */
  metrics: Record<string, number>;
};

export type DailyCounters = {
  ordersCount: number;
  voidedOrders: number;
  voidedLines: number;
  refundCount: number;
  refundMinor: number;
  discountMinor: number;
  salesMinor: number;
  manualDiscounts: number;
  noSaleDrawerOpens: number;
  offlineOrders: number;
};

const DEFAULT_THRESHOLDS = {
  /** void rate (voided / orders) jitne se zyada ho to alert */
  voidRateBps: 500, // 5%
  refundRateBps: 300, // 3% of sales
  discountShareBps: 1500, // 15% of sales
  noSaleOpens: 5,
  offlineShareBps: 2500, // 25% orders offline
  /** drawer variance rupees (paisa) */
  drawerVarianceMinor: 20_000, // Rs 200
};

export type AnomalyThresholds = typeof DEFAULT_THRESHOLDS;

function bps(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 10_000);
}

/**
 * Ek din ke counters se alerts.
 * `profileId` diya jaye to "usi banday ke" alerts; na ho to poore din ke.
 */
export function detectAnomalies(
  counters: DailyCounters,
  options: { thresholds?: Partial<AnomalyThresholds>; profileId?: string | null; drawerVarianceMinor?: number } = {},
): Anomaly[] {
  const t = { ...DEFAULT_THRESHOLDS, ...(options.thresholds ?? {}) };
  const profileId = options.profileId ?? null;
  const out: Anomaly[] = [];

  const voidRate = bps(counters.voidedOrders + counters.voidedLines, Math.max(counters.ordersCount, 1));
  if (voidRate >= t.voidRateBps && counters.ordersCount >= 5) {
    out.push({
      kind: "voids_spike",
      severity: voidRate >= t.voidRateBps * 3 ? "high" : voidRate >= t.voidRateBps * 2 ? "medium" : "low",
      score: Math.min(100, Math.round((voidRate / t.voidRateBps) * 40)),
      title: "Voids above normal",
      detail: `${counters.voidedOrders} voided orders and ${counters.voidedLines} voided lines out of ${counters.ordersCount} orders.`,
      profileId,
      metrics: { voidRateBps: voidRate, voidedOrders: counters.voidedOrders, orders: counters.ordersCount },
    });
  }

  const refundRate = bps(counters.refundMinor, Math.max(counters.salesMinor, 1));
  if (refundRate >= t.refundRateBps && counters.refundMinor > 0) {
    out.push({
      kind: "refunds_spike",
      severity: refundRate >= t.refundRateBps * 3 ? "high" : "medium",
      score: Math.min(100, Math.round((refundRate / t.refundRateBps) * 45)),
      title: "Refunds above normal",
      detail: `${counters.refundCount} refunds worth ${counters.refundMinor} paisa on ${counters.salesMinor} paisa of sales.`,
      profileId,
      metrics: { refundRateBps: refundRate, refundMinor: counters.refundMinor, salesMinor: counters.salesMinor },
    });
  }

  const discountShare = bps(counters.discountMinor, Math.max(counters.salesMinor, 1));
  if (discountShare >= t.discountShareBps && counters.manualDiscounts > 0) {
    out.push({
      kind: "discount_heavy",
      severity: discountShare >= t.discountShareBps * 2 ? "high" : "medium",
      score: Math.min(100, Math.round((discountShare / t.discountShareBps) * 40)),
      title: "Discounts are a large share of sales",
      detail: `${counters.manualDiscounts} manual discounts took ${(discountShare / 100).toFixed(1)}% of sales.`,
      profileId,
      metrics: { discountShareBps: discountShare, manualDiscounts: counters.manualDiscounts },
    });
  }

  const variance = options.drawerVarianceMinor ?? 0;
  if (Math.abs(variance) >= t.drawerVarianceMinor) {
    out.push({
      kind: "drawer_variance",
      severity: Math.abs(variance) >= t.drawerVarianceMinor * 3 ? "high" : "medium",
      score: Math.min(100, Math.round((Math.abs(variance) / t.drawerVarianceMinor) * 35)),
      title: variance < 0 ? "Cash drawer is short" : "Cash drawer is over",
      detail: `Drawer counted ${Math.abs(variance)} paisa ${variance < 0 ? "less" : "more"} than expected.`,
      profileId,
      metrics: { varianceMinor: variance },
    });
  }

  if (counters.noSaleDrawerOpens >= t.noSaleOpens) {
    out.push({
      kind: "no_sale_drawer",
      severity: counters.noSaleDrawerOpens >= t.noSaleOpens * 2 ? "high" : "low",
      score: Math.min(100, counters.noSaleDrawerOpens * 8),
      title: "Drawer opened without a sale",
      detail: `${counters.noSaleDrawerOpens} no-sale drawer opens today.`,
      profileId,
      metrics: { noSaleDrawerOpens: counters.noSaleDrawerOpens },
    });
  }

  const offlineShare = bps(counters.offlineOrders, Math.max(counters.ordersCount, 1));
  if (offlineShare >= t.offlineShareBps && counters.offlineOrders > 0) {
    out.push({
      kind: "offline_burst",
      severity: offlineShare >= 5000 ? "high" : "low",
      score: Math.min(100, Math.round((offlineShare / t.offlineShareBps) * 30)),
      title: "Many orders taken offline",
      detail: `${counters.offlineOrders} of ${counters.ordersCount} orders were taken offline — check the outbox and network.`,
      profileId,
      metrics: { offlineShareBps: offlineShare, offlineOrders: counters.offlineOrders },
    });
  }

  return out.sort((a, b) => b.score - a.score);
}

/** Screen ka ek line ka khulasa: "2 alerts — 1 high". */
export function anomalySummary(list: Anomaly[]): { total: number; high: number; medium: number; low: number } {
  return {
    total: list.length,
    high: list.filter((a) => a.severity === "high").length,
    medium: list.filter((a) => a.severity === "medium").length,
    low: list.filter((a) => a.severity === "low").length,
  };
}

/**
 * Ghante ke hisaab se bikri ka pattern: aakhri ghante mein 40% se zyada girti ho
 * to alert (chori ka aam pattern — shaam ko bill kam dikhana).
 */
export function detectLateNightDrop(
  hourly: Array<{ hour: number; salesMinor: number }>,
  options: { closeHour?: number } = {},
): Anomaly | null {
  const closeHour = options.closeHour ?? 23;
  if (hourly.length < 4) return null;

  const lastHour = hourly.find((row) => row.hour === closeHour - 1);
  if (!lastHour) return null;

  const peak = Math.max(...hourly.filter((row) => row.hour < closeHour - 2).map((row) => row.salesMinor), 0);
  if (peak <= 0 || lastHour.salesMinor >= peak) return null;

  const drop = Math.round(((peak - lastHour.salesMinor) / peak) * 100);
  if (drop < 60) return null;

  return {
    kind: "late_night_drop",
    severity: drop >= 85 ? "medium" : "low",
    score: Math.min(100, drop),
    title: "Sales fall away in the last hour",
    detail: `The last hour sold ${drop}% less than the evening peak (${lateHint(lastHour.hour)}).`,
    profileId: null,
    metrics: { dropPercent: drop, peakMinor: peak, lastHourMinor: lastHour.salesMinor },
  };
}

function lateHint(hour: number): string {
  const hh = String(hour).padStart(2, "0");
  return `${hh}:00–${String((hour + 1) % 24).padStart(2, "0")}:00`;
}

/** Alerts ko severity ke hisaab se rank karna (screen ke liye). */
export function rankAnomalies(list: Anomaly[]): Anomaly[] {
  const weight: Record<Severity, number> = { high: 3, medium: 2, low: 1 };
  return list
    .slice()
    .sort((a, b) => weight[b.severity] - weight[a.severity] || b.score - a.score);
}

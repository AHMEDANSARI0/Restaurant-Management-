/**
 * Phase 60 — low-stock alerts (pure).
 *
 * Pehle `is_low` ek boolean tha: "stock reorder se kam hai". Masla: 1 kg bacha ho
 * ya ek dana — dono "low" dikhte the. Ab teen darje hain aur unke saath **kitne din
 * chalega** (agar pichle 14 din ki khapat mojood ho) — owner ko faisla karna aasan
 * hota hai.
 *
 * Yahan koi DB/notification nahi: sirf hisaab. DB se aane wala data
 * `lib/inventory/data.ts` deta hai, notification `events.ts`.
 */

export type StockSeverity = "out" | "critical" | "low" | "ok";

export type LowStockInput = {
  ingredientId: string;
  name: string;
  nameUr?: string | null;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  /** Pichle 14 din ki average roz ki khapat (milli), na ho to null. */
  dailyUsageMilli?: number | null;
  costPer1000Minor?: number;
};

export type LowStockRow = {
  ingredientId: string;
  name: string;
  nameUr: string | null;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  severity: StockSeverity;
  /** Kitne din chalega (usage na ho to null) — "3 din" jaisa. */
  daysOfCover: number | null;
  /** Kharidna chahiye (reorder tak pahunchne ke liye, kam se kam 1 din ka usage). */
  suggestedQtyMilli: number;
  suggestedValueMinor: number;
  /** Alert ki tarteeb: chhota number pehle. */
  rank: number;
};

function severityOf(stockMilli: number, reorderLevelMilli: number): StockSeverity {
  // Reorder level 0 = ye ingredient track hi nahi hota (Phase 8 ka rule) — alert nahi.
  if (reorderLevelMilli <= 0) return "ok";
  if (stockMilli <= 0) return "out";
  if (stockMilli <= reorderLevelMilli / 2) return "critical";
  if (stockMilli <= reorderLevelMilli) return "low";
  return "ok";
}

const RANK: Record<StockSeverity, number> = { out: 0, critical: 1, low: 2, ok: 3 };

/**
 * Ek ingredient ka alert. `null` = alert nahi (stock theek hai) — is se caller ko
 * filter karna nahi parta.
 */
export function evaluateLowStock(input: LowStockInput): LowStockRow | null {
  const severity = severityOf(input.stockMilli, input.reorderLevelMilli);
  if (severity === "ok") return null;

  const usage = input.dailyUsageMilli && input.dailyUsageMilli > 0 ? input.dailyUsageMilli : null;
  const daysOfCover = usage === null ? null : Math.max(0, Math.floor(input.stockMilli / usage));

  // Kharidne ki miqdaar: reorder level tak + (agar usage hai) 3 din ka buffer.
  const target = Math.max(
    input.reorderLevelMilli,
    usage === null ? 0 : usage * 3,
  );
  const suggestedQtyMilli = Math.max(0, Math.round(target - Math.max(0, input.stockMilli)));
  const suggestedValueMinor = Math.round(
    (suggestedQtyMilli * (input.costPer1000Minor ?? 0)) / 1_000_000,
  );

  return {
    ingredientId: input.ingredientId,
    name: input.name,
    nameUr: input.nameUr ?? null,
    unit: input.unit,
    stockMilli: input.stockMilli,
    reorderLevelMilli: input.reorderLevelMilli,
    severity,
    daysOfCover,
    suggestedQtyMilli,
    suggestedValueMinor,
    rank: RANK[severity],
  };
}

/** Poori list: alerts nikal kar tarteeb deta hai (khatam pehle, phir critical). */
export function buildLowStockList(rows: readonly LowStockInput[]): LowStockRow[] {
  return rows
    .map(evaluateLowStock)
    .filter((row): row is LowStockRow => row !== null)
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      // Same darja: jis ka din kam, woh pehle. Din maloom na ho to aakhir mein.
      const left = a.daysOfCover ?? Number.POSITIVE_INFINITY;
      const right = b.daysOfCover ?? Number.POSITIVE_INFINITY;
      if (left !== right) return left - right;
      return a.name.localeCompare(b.name);
    });
}

/** Notification/panel ke liye ek line ka text. */
export function lowStockLine(row: LowStockRow): string {
  const qty = (milli: number) => {
    const base = milli / 1000;
    if (row.unit === "piece") return `${Math.round(base * 1000) / 1000} pcs`;
    const text = base >= 1000 ? `${Math.round((base / 1000) * 1000) / 1000} kg` : `${Math.round(base * 1000) / 1000} g`;
    return row.unit === "ml" ? text.replace("kg", "L").replace(" g", " ml") : text;
  };

  const head = `${row.name}: ${qty(Math.max(0, row.stockMilli))} bacha`;
  const cover = row.daysOfCover === null ? null : `${row.daysOfCover} din ka`;
  return cover ? `${head} (${cover})` : head;
}

export type LowStockSummary = {
  out: number;
  critical: number;
  low: number;
  total: number;
  /** Kharidne ka total kharcha (suggested). */
  purchaseValueMinor: number;
};

export function summarizeLowStock(rows: readonly LowStockRow[]): LowStockSummary {
  return {
    out: rows.filter((row) => row.severity === "out").length,
    critical: rows.filter((row) => row.severity === "critical").length,
    low: rows.filter((row) => row.severity === "low").length,
    total: rows.length,
    purchaseValueMinor: rows.reduce((sum, row) => sum + row.suggestedValueMinor, 0),
  };
}

/** Ek ingredient ka roz ka usage stock_movements se (pure hisaab). */
export type UsageMovement = { ingredientId: string; kind: string; quantityDeltaMilli: number; createdAt: string };

export function dailyUsageFrom(
  movements: readonly UsageMovement[],
  options: { now: string; days: number },
): Map<string, number> {
  const end = Date.parse(options.now);
  const start = end - options.days * 86_400_000;
  const totals = new Map<string, number>();

  for (const movement of movements) {
    // Sirf sale se gaya maal "usage" hai — wastage/purchase/adjustment nahi.
    if (movement.kind !== "consumption" && movement.kind !== "reversal") continue;
    const at = Date.parse(movement.createdAt);
    if (Number.isNaN(at) || at < start || at > end) continue;
    const used = -movement.quantityDeltaMilli;
    totals.set(movement.ingredientId, (totals.get(movement.ingredientId) ?? 0) + used);
  }

  const daily = new Map<string, number>();
  for (const [ingredientId, used] of totals) {
    daily.set(ingredientId, Math.round(used / options.days));
  }
  return daily;
}

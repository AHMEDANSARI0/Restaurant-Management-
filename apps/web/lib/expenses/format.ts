/**
 * Expenses + P&L ke pure helpers (koi DB/React nahi — is liye test karna asaan hai).
 */

export type PnlRaw = Record<string, unknown>;

export type PnlView = {
  branchId: string;
  from: string;
  to: string;
  ordersCount: number;
  grossSalesMinor: number;
  discountMinor: number;
  taxMinor: number;
  salesMinor: number;
  refundsMinor: number;
  refundsCount: number;
  netSalesMinor: number;
  revenueMinor: number;
  foodCostMinor: number;
  wastageMinor: number;
  expensesMinor: number;
  expensesCount: number;
  grossProfitMinor: number;
  netProfitMinor: number;
  foodCostBps: number;
  netMarginBps: number;
  expensesByCategory: Array<{ category: string; count: number; amountMinor: number }>;
  taxRates: Array<{ rateBps: number; taxableMinor: number; taxMinor: number }>;
  daily: Array<{ date: string; orders: number; salesMinor: number; refundsMinor: number; expensesMinor: number }>;
};

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** RPC ka jsonb → typed view (ghalat/missing field par safe defaults). */
export function toPnlView(raw: unknown): PnlView {
  const data = (raw ?? {}) as PnlRaw;

  const revenueMinor = num(data.revenue_minor);
  const foodCostMinor = num(data.food_cost_minor);
  const expensesMinor = num(data.expenses_minor);

  return {
    branchId: str(data.branch_id),
    from: str(data.from),
    to: str(data.to),
    ordersCount: num(data.orders_count),
    grossSalesMinor: num(data.gross_sales_minor),
    discountMinor: num(data.discount_minor),
    taxMinor: num(data.tax_minor),
    salesMinor: num(data.sales_minor),
    refundsMinor: num(data.refunds_minor),
    refundsCount: num(data.refunds_count),
    netSalesMinor: num(data.net_sales_minor),
    revenueMinor,
    foodCostMinor,
    wastageMinor: num(data.wastage_minor),
    expensesMinor,
    expensesCount: num(data.expenses_count),
    // Derived values ko dobara compute karte hain — UI kabhi ghalat number na dikhaye
    grossProfitMinor: revenueMinor - foodCostMinor,
    netProfitMinor: revenueMinor - foodCostMinor - expensesMinor,
    foodCostBps: marginBps(foodCostMinor, revenueMinor),
    netMarginBps: marginBps(revenueMinor - foodCostMinor - expensesMinor, revenueMinor),
    expensesByCategory: arr(data.expenses_by_category).map((row) => {
      const item = (row ?? {}) as PnlRaw;
      return {
        category: str(item.category, "other"),
        count: num(item.count),
        amountMinor: num(item.amount_minor),
      };
    }),
    taxRates: arr(data.tax_rates).map((row) => {
      const item = (row ?? {}) as PnlRaw;
      return {
        rateBps: num(item.rate_bps),
        taxableMinor: num(item.taxable_minor),
        taxMinor: num(item.tax_minor),
      };
    }),
    daily: arr(data.daily).map((row) => {
      const item = (row ?? {}) as PnlRaw;
      return {
        date: str(item.date),
        orders: num(item.orders),
        salesMinor: num(item.sales_minor),
        refundsMinor: num(item.refunds_minor),
        expensesMinor: num(item.expenses_minor),
      };
    }),
  };
}

/** basis points (1% = 100 bps) — revenue zero ho to 0. */
export function marginBps(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((part * 10000) / total);
}

/** 1250 bps → "12.5%" */
export function formatBps(bps: number): string {
  if (!Number.isFinite(bps)) return "0%";
  return `${(bps / 100).toFixed(1)}%`;
}

/**
 * User ka likha amount → minor units. "1,200.50", "Rs 500", "500.5" — sab chalti hain.
 * Ghalat / zero / negative par null (caller error dikhata hai).
 */
export function parseAmountToMinor(input: string): number | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/^rs\.?\s*/i, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const minor = Math.round(Number(cleaned) * 100);
  if (!Number.isFinite(minor) || minor <= 0) return null;
  // 10 crore se zyada ek entry — SQL bhi rokta hai
  if (minor > 100_000_000_000) return null;
  return minor;
}

/** Aaj ki date (YYYY-MM-DD) — tenant timezone offset (Pakistan +5) ke saath. */
export function todayISO(timezoneOffsetHours = 5): string {
  return new Date(Date.now() + timezoneOffsetHours * 3_600_000).toISOString().slice(0, 10);
}

export type DateRange = { from: string; to: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Mahine ka pehla aur aakhri din. */
export function monthRange(today: string): DateRange {
  const safe = isValidDate(today) ? today : new Date().toISOString().slice(0, 10);
  const [year, month] = safe.split("-");
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return { from: `${year}-${month}-01`, to: `${year}-${month}-${String(lastDay).padStart(2, "0")}` };
}

/** Aaj se pichhle n din (aaj shamil). */
export function lastNDays(today: string, days: number): DateRange {
  const safe = isValidDate(today) ? today : new Date().toISOString().slice(0, 10);
  const span = Math.max(1, Math.min(366, Math.floor(days)));
  const start = new Date(Date.parse(`${safe}T00:00:00Z`) - (span - 1) * 86_400_000);
  return { from: start.toISOString().slice(0, 10), to: safe };
}

/** Period label — "1 Dec 2026 – 31 Dec 2026". */
export function periodLabel(range: DateRange): string {
  const format = (value: string) => {
    if (!isValidDate(value)) return value;
    const date = new Date(`${value}T00:00:00Z`);
    return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  };
  return `${format(range.from)} – ${format(range.to)}`;
}

/** Range validate + swap (ulti ho to theek) + max 366 din. */
export function clampRange(range: Partial<DateRange>, today: string, maxDays = 366): DateRange {
  const from = isValidDate(range.from ?? "") ? (range.from as string) : monthRange(today).from;
  const to = isValidDate(range.to ?? "") ? (range.to as string) : today;
  const [start, end] = from <= to ? [from, to] : [to, from];
  const span = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  if (span <= maxDays) return { from: start, to: end };
  const shifted = new Date(Date.parse(`${end}T00:00:00Z`) - (maxDays - 1) * 86_400_000);
  return { from: shifted.toISOString().slice(0, 10), to: end };
}

/** P&L statement ki lines — UI aur CSV dono isi se bante hain. */
import type { Translate } from "@/lib/i18n";

export type PnlLine = {
  label: string;
  amountMinor: number;
  kind: "income" | "cost" | "total" | "profit";
  hint?: string;
};

export function pnlLines(view: PnlView, tr: Translate): PnlLine[] {
  return [
    { label: "Gross sales (before discount)", amountMinor: view.grossSalesMinor, kind: "income" },
    { label: "Discounts", amountMinor: -view.discountMinor, kind: "cost", hint: tr("coupons + manual") },
    { label: "Tax collected", amountMinor: -view.taxMinor, kind: "cost", hint: tr("sarkar ka paisa") },
    { label: "Refunds", amountMinor: -view.refundsMinor, kind: "cost", hint: tr("{count} refund(s)", { count: view.refundsCount }) },
    { label: "Net revenue", amountMinor: view.revenueMinor, kind: "total" },
    { label: "Food cost (recipes)", amountMinor: -view.foodCostMinor, kind: "cost", hint: tr("{percent} of revenue", { percent: formatBps(view.foodCostBps) }) },
    { label: "Gross profit", amountMinor: view.grossProfitMinor, kind: "total" },
    { label: "Expenses (kharcha)", amountMinor: -view.expensesMinor, kind: "cost", hint: tr("{count} entry(s)", { count: view.expensesCount }) },
    { label: "Net profit", amountMinor: view.netProfitMinor, kind: "profit", hint: tr("{percent} margin", { percent: formatBps(view.netMarginBps) }) },
  ];
}

export function profitTone(minor: number): "good" | "bad" {
  return minor >= 0 ? "good" : "bad";
}

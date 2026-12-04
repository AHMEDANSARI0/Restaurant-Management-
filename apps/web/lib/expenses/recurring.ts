/**
 * Phase 45.2 — recurring kharche (kiraya, bijli, salary).
 *
 * Aik dafa set karein, har mahine khud post hote hain. Sab kuch pure:
 *   - agli tareekh ka hisaab (SQL ke `recurring_next_run` jaisa)
 *   - form ki jaanch
 *   - mahine ka total aur "aaj due" list
 */

export const RECURRING_CATEGORIES = [
  "rent",
  "utilities",
  "salaries",
  "gas",
  "packaging",
  "maintenance",
  "marketing",
  "transport",
  "supplies",
  "other",
] as const;
export type RecurringCategory = (typeof RECURRING_CATEGORIES)[number];

export const PAID_VIA = ["cash", "bank", "wallet", "other"] as const;

export type RecurringExpense = {
  id: string;
  name: string;
  category: string;
  amountMinor: number;
  paidVia: string;
  vendor: string | null;
  note: string | null;
  dayOfMonth: number;
  nextRunOn: string;
  lastPostedOn: string | null;
  isActive: boolean;
  due: boolean;
};

export type RecurringInput = {
  name: string;
  category: string;
  amountMinor: number;
  paidVia: string;
  dayOfMonth: number;
  vendor?: string | null;
  note?: string | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** SQL ka `recurring_next_run` — 1 se 28 tak hi din, is liye mahina chhota ho to bhi masla nahi. */
export function nextRunOn(dayOfMonth: number, fromIso: string): string {
  const day = Math.min(28, Math.max(1, Math.trunc(dayOfMonth)));
  const from = fromIso.slice(0, 10);
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));

  const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (candidate >= from) return candidate;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function validateRecurring(input: RecurringInput): "name" | "amount" | "day" | "category" | "paid_via" | null {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) return "name";
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) return "amount";
  if (!Number.isInteger(input.dayOfMonth) || input.dayOfMonth < 1 || input.dayOfMonth > 28) return "day";
  if (!(RECURRING_CATEGORIES as readonly string[]).includes(input.category)) return "category";
  if (!(PAID_VIA as readonly string[]).includes(input.paidVia)) return "paid_via";
  return null;
}

export function categoryLabelKey(category: string): string {
  const map: Record<string, string> = {
    rent: "Rent",
    utilities: "Utilities",
    salaries: "Salaries",
    gas: "Gas",
    packaging: "Packaging",
    maintenance: "Maintenance",
    marketing: "Marketing",
    transport: "Transport",
    supplies: "Supplies",
    other: "Other",
  };
  return map[category] ?? "Other";
}

export function paidViaLabelKey(code: string): string {
  const map: Record<string, string> = {
    cash: "Cash",
    bank: "Bank",
    wallet: "Wallet",
    other: "Other",
  };
  return map[code] ?? "Other";
}

/** Aaj (ya pehle) post hone wale — sirf active. */
export function dueRecurring(rows: readonly RecurringExpense[], todayIso: string): RecurringExpense[] {
  return rows
    .filter((row) => row.isActive && row.nextRunOn.slice(0, 10) <= todayIso)
    .sort((a, b) => a.nextRunOn.localeCompare(b.nextRunOn));
}

export function monthlyTotalMinor(rows: readonly RecurringExpense[]): number {
  return rows.filter((row) => row.isActive).reduce((sum, row) => sum + row.amountMinor, 0);
}

export function yearlyTotalMinor(rows: readonly RecurringExpense[]): number {
  return monthlyTotalMinor(rows) * 12;
}

export function parseRecurring(raw: Record<string, unknown>): RecurringExpense {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    category: String(raw.category ?? "other"),
    amountMinor: Number(raw.amount_minor ?? 0),
    paidVia: String(raw.paid_via ?? "cash"),
    vendor: raw.vendor ? String(raw.vendor) : null,
    note: raw.note ? String(raw.note) : null,
    dayOfMonth: Number(raw.day_of_month ?? 1),
    nextRunOn: String(raw.next_run_on ?? "").slice(0, 10),
    lastPostedOn: raw.last_posted_on ? String(raw.last_posted_on).slice(0, 10) : null,
    isActive: raw.is_active !== false,
    due: Boolean(raw.due),
  };
}

export function parseRecurringList(raw: unknown): RecurringExpense[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => parseRecurring(row as Record<string, unknown>));
}

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function mapRecurringError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("amount must be positive")) return "amount";
  if (text.includes("name is required")) return "name";
  if (text.includes("branch not found")) return "branch";
  if (text.includes("not found")) return "not_found";
  if (text.includes("closed") || text.includes("period")) return "period_locked";
  return "failed";
}

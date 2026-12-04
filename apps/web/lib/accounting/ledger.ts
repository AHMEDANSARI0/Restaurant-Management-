export const LEDGER_KINDS = ["sale", "payment", "refund", "expense", "supplier_payment"] as const;

export type LedgerKind = (typeof LEDGER_KINDS)[number];

export type LedgerRow = {
  entryDate: string;
  kind: string;
  reference: string;
  party: string;
  inMinor: number;
  outMinor: number;
  isCash: boolean;
};

export type LedgerTotals = {
  salesMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  netCashMinor: number;
  rows: number;
};

export type DayTotals = {
  date: string;
  salesMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  netCashMinor: number;
};

export type PeriodInput = { start: string; end: string; today: string };

export const MAX_PERIOD_DAYS = 400;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dayMs(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
}

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(dayMs(value));
}

export function dayCount(start: string, end: string): number {
  return Math.round((dayMs(end) - dayMs(start)) / 86_400_000) + 1;
}

export function validatePeriod(input: PeriodInput): string | null {
  if (!isIsoDate(input.start) || !isIsoDate(input.end)) return "dates";
  if (input.end < input.start) return "order";
  if (input.end > input.today) return "future";
  if (dayCount(input.start, input.end) > MAX_PERIOD_DAYS) return "too_long";
  return null;
}

export function periodLabel(start: string, end: string): string {
  return `${start} → ${end}`;
}

export function coversDate(start: string, end: string, date: string): boolean {
  return date >= start && date <= end;
}

export function kindLabelKey(kind: string): string {
  if (kind === "sale") return "Sale";
  if (kind === "payment") return "Payment in";
  if (kind === "refund") return "Refund";
  if (kind === "expense") return "Expense";
  if (kind === "supplier_payment") return "Supplier payment";
  return "Other";
}

export function signedMinor(row: Pick<LedgerRow, "inMinor" | "outMinor">): number {
  return row.inMinor - row.outMinor;
}

export function ledgerTotals(rows: readonly LedgerRow[]): LedgerTotals {
  let salesMinor = 0;
  let cashInMinor = 0;
  let cashOutMinor = 0;

  for (const row of rows) {
    if (row.kind === "sale") {
      salesMinor += row.inMinor;
      continue;
    }

    if (row.isCash) {
      cashInMinor += row.inMinor;
      cashOutMinor += row.outMinor;
    }
  }

  return {
    salesMinor,
    cashInMinor,
    cashOutMinor,
    netCashMinor: cashInMinor - cashOutMinor,
    rows: rows.length,
  };
}

export function groupByDay(rows: readonly LedgerRow[]): DayTotals[] {
  const map = new Map<string, DayTotals>();

  for (const row of rows) {
    const day =
      map.get(row.entryDate) ??
      { date: row.entryDate, salesMinor: 0, cashInMinor: 0, cashOutMinor: 0, netCashMinor: 0 };

    if (row.kind === "sale") day.salesMinor += row.inMinor;
    else if (row.isCash) {
      day.cashInMinor += row.inMinor;
      day.cashOutMinor += row.outMinor;
    }

    day.netCashMinor = day.cashInMinor - day.cashOutMinor;
    map.set(row.entryDate, day);
  }

  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function sortLedger(rows: readonly LedgerRow[]): LedgerRow[] {
  return [...rows].sort(
    (a, b) =>
      a.entryDate.localeCompare(b.entryDate) ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      a.reference.localeCompare(b.reference),
  );
}

function kindOrder(kind: string): number {
  const index = (LEDGER_KINDS as readonly string[]).indexOf(kind);
  return index === -1 ? LEDGER_KINDS.length : index;
}

export function parseLedgerRow(raw: Record<string, unknown>): LedgerRow {
  return {
    entryDate: String(raw.entry_date ?? "").slice(0, 10),
    kind: String(raw.kind ?? "other"),
    reference: String(raw.reference ?? ""),
    party: String(raw.party ?? ""),
    inMinor: Number(raw.in_minor ?? 0),
    outMinor: Number(raw.out_minor ?? 0),
    isCash: Boolean(raw.is_cash),
  };
}

export function ledgerCsvRows(rows: readonly LedgerRow[]): (string | number)[][] {
  return sortLedger(rows).map((row) => [
    row.entryDate,
    row.kind,
    row.reference,
    row.party,
    row.inMinor > 0 ? (row.inMinor / 100).toFixed(2) : "",
    row.outMinor > 0 ? (row.outMinor / 100).toFixed(2) : "",
    row.isCash ? "cash" : "accrual",
  ]);
}

export const LEDGER_CSV_HEADER = [
  "date",
  "kind",
  "reference",
  "party",
  "in",
  "out",
  "flow",
] as const;

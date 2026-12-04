export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;

export type AgingBucket = (typeof AGING_BUCKETS)[number];

export type BillStatus = "open" | "partial" | "paid" | "void";

export type BillLike = {
  id: string;
  supplierId: string;
  supplierName: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  amountMinor: number;
  paidMinor: number;
  /** Phase 45.2 — supplier credit notes (bill mein kami). */
  creditMinor?: number;
  status: string;
};

export type AgingTotals = {
  currentMinor: number;
  d1_30Minor: number;
  d31_60Minor: number;
  d61_90Minor: number;
  d90PlusMinor: number;
  totalMinor: number;
  overdueMinor: number;
};

export type SupplierPayableRow = {
  supplierId: string;
  supplierName: string;
  bills: number;
  dueMinor: number;
  overdueMinor: number;
  worstDaysLate: number;
};

const DAY_MS = 86_400_000;

function toDate(iso: string): number {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(year, (month ?? 1) - 1, day ?? 1);
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((toDate(toISO) - toDate(fromISO)) / DAY_MS);
}

export function daysLate(bill: Pick<BillLike, "dueDate">, todayISO: string): number {
  return daysBetween(bill.dueDate, todayISO);
}

export function remainingMinor(bill: Pick<BillLike, "amountMinor" | "paidMinor" | "creditMinor">): number {
  return Math.max(0, bill.amountMinor - bill.paidMinor - (bill.creditMinor ?? 0));
}

export function billStatus(bill: Pick<BillLike, "status" | "amountMinor" | "paidMinor" | "creditMinor">): BillStatus {
  if (bill.status === "void") return "void";
  if (bill.paidMinor + (bill.creditMinor ?? 0) >= bill.amountMinor) return "paid";
  if (bill.paidMinor > 0) return "partial";
  return "open";
}

export function isOverdue(bill: BillLike, todayISO: string): boolean {
  if (billStatus(bill) === "paid" || billStatus(bill) === "void") return false;
  return daysLate(bill, todayISO) > 0;
}

export function agingBucket(bill: BillLike, todayISO: string): AgingBucket | null {
  const status = billStatus(bill);
  if (status === "paid" || status === "void") return null;

  const late = daysLate(bill, todayISO);
  if (late <= 0) return "current";
  if (late <= 30) return "d1_30";
  if (late <= 60) return "d31_60";
  if (late <= 90) return "d61_90";
  return "d90_plus";
}

export function agingTotals(bills: readonly BillLike[], todayISO: string): AgingTotals {
  const totals: AgingTotals = {
    currentMinor: 0,
    d1_30Minor: 0,
    d31_60Minor: 0,
    d61_90Minor: 0,
    d90PlusMinor: 0,
    totalMinor: 0,
    overdueMinor: 0,
  };

  for (const bill of bills) {
    const bucket = agingBucket(bill, todayISO);
    if (!bucket) continue;

    const due = remainingMinor(bill);
    totals.totalMinor += due;
    if (bucket !== "current") totals.overdueMinor += due;

    if (bucket === "current") totals.currentMinor += due;
    else if (bucket === "d1_30") totals.d1_30Minor += due;
    else if (bucket === "d31_60") totals.d31_60Minor += due;
    else if (bucket === "d61_90") totals.d61_90Minor += due;
    else totals.d90PlusMinor += due;
  }

  return totals;
}

export function supplierRows(bills: readonly BillLike[], todayISO: string): SupplierPayableRow[] {
  const map = new Map<string, SupplierPayableRow>();

  for (const bill of bills) {
    const bucket = agingBucket(bill, todayISO);
    if (!bucket) continue;

    const due = remainingMinor(bill);
    const late = daysLate(bill, todayISO);
    const row =
      map.get(bill.supplierId) ??
      {
        supplierId: bill.supplierId,
        supplierName: bill.supplierName,
        bills: 0,
        dueMinor: 0,
        overdueMinor: 0,
        worstDaysLate: 0,
      };

    row.bills += 1;
    row.dueMinor += due;
    if (late > 0) {
      row.overdueMinor += due;
      row.worstDaysLate = Math.max(row.worstDaysLate, late);
    }

    map.set(bill.supplierId, row);
  }

  return [...map.values()].sort(
    (a, b) => b.overdueMinor - a.overdueMinor || b.dueMinor - a.dueMinor || a.supplierName.localeCompare(b.supplierName),
  );
}

export function canPay(
  bill: Pick<BillLike, "status" | "amountMinor" | "paidMinor">,
  amountMinor: number,
): { ok: true } | { ok: false; error: "void" | "paid" | "amount" | "overpay" } {
  if (bill.status === "void") return { ok: false, error: "void" };

  const due = remainingMinor(bill);
  if (due <= 0) return { ok: false, error: "paid" };
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return { ok: false, error: "amount" };
  if (amountMinor > due) return { ok: false, error: "overpay" };

  return { ok: true };
}

export function canVoid(bill: Pick<BillLike, "status" | "paidMinor">): boolean {
  return bill.status !== "void" && bill.paidMinor === 0;
}

export function buyDateIssues(input: { billDate: string; dueDate: string; todayISO: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.billDate)) return "bill_date";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) return "due_date";
  if (daysBetween(input.billDate, input.dueDate) < 0) return "due_before_bill";
  if (daysBetween(input.billDate, input.todayISO) < -1) return "future";
  return null;
}

export function parseAmountMinor(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const value = Math.round(Number(cleaned) * 100);
  return value > 0 ? value : null;
}

export function statusLabelKey(status: BillStatus): string {
  if (status === "paid") return "Paid";
  if (status === "partial") return "Part paid";
  if (status === "void") return "Void";
  return "Open";
}

export function bucketLabelKey(bucket: AgingBucket): string {
  if (bucket === "current") return "Not due yet";
  if (bucket === "d1_30") return "1–30 days late";
  if (bucket === "d31_60") return "31–60 days late";
  if (bucket === "d61_90") return "61–90 days late";
  return "90+ days late";
}

export function dueText(bill: Pick<BillLike, "dueDate">, todayISO: string): string {
  const late = daysLate(bill, todayISO);

  if (late === 0) return "Due today";
  if (late > 0) return `${late} ${late === 1 ? "day" : "days"} late`;
  const left = -late;
  return `Due in ${left} ${left === 1 ? "day" : "days"}`;
}

export function sortBills(bills: readonly BillLike[], todayISO: string): BillLike[] {
  const rank = (bill: BillLike): number => {
    const status = billStatus(bill);
    if (status === "void") return 3;
    if (status === "paid") return 2;
    return isOverdue(bill, todayISO) ? 0 : 1;
  };

  return [...bills].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    const byDue = a.dueDate.localeCompare(b.dueDate);
    if (byDue !== 0) return byDue;
    return a.billNumber.localeCompare(b.billNumber);
  });
}

export function paidRatio(bill: Pick<BillLike, "amountMinor" | "paidMinor">): number {
  if (bill.amountMinor <= 0) return 0;
  return Math.min(1, Math.max(0, bill.paidMinor / bill.amountMinor));
}

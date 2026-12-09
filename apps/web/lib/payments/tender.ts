/** Phase 58 — `gift_card` bhi ek method hai (redeem server par hota hai). */
export type PaymentMethodCode = "cash" | "card" | "cod" | "wallet_transfer" | "gift_card";

export type TenderInput = {
  method: PaymentMethodCode;
  amountMinor: number;
  tenderedMinor?: number;
  dueMinor: number;
};

export type TenderResult =
  | { ok: true; amountMinor: number; tenderedMinor: number | null; changeMinor: number }
  | { ok: false; error: TenderError };

export type TenderError =
  | "amount_not_positive"
  | "amount_exceeds_due"
  | "already_paid"
  | "tendered_below_amount"
  | "change_not_allowed";

export const TENDER_ERRORS: Record<TenderError, string> = {
  amount_not_positive: "Amount must be greater than zero.",
  amount_exceeds_due: "Amount is more than what is still due.",
  already_paid: "This order is already fully paid.",
  tendered_below_amount: "Cash received is less than the amount being paid.",
  change_not_allowed: "Change is only possible for cash payments.",
};

export function remainingDue(totalMinor: number, paidMinor: number): number {
  return Math.max(0, totalMinor - paidMinor);
}

export function computeChange(tenderedMinor: number, amountMinor: number): number {
  if (tenderedMinor <= amountMinor) return 0;
  return tenderedMinor - amountMinor;
}

export function validateTender(input: TenderInput): TenderResult {
  if (input.dueMinor <= 0) return { ok: false, error: "already_paid" };
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    return { ok: false, error: "amount_not_positive" };
  }
  if (input.amountMinor > input.dueMinor) return { ok: false, error: "amount_exceeds_due" };

  if (input.method === "cash") {
    const tendered = input.tenderedMinor ?? input.amountMinor;
    if (!Number.isInteger(tendered) || tendered < input.amountMinor) {
      return { ok: false, error: "tendered_below_amount" };
    }
    return {
      ok: true,
      amountMinor: input.amountMinor,
      tenderedMinor: tendered,
      changeMinor: computeChange(tendered, input.amountMinor),
    };
  }

  if (input.tenderedMinor !== undefined && input.tenderedMinor !== input.amountMinor) {
    return { ok: false, error: "change_not_allowed" };
  }

  return { ok: true, amountMinor: input.amountMinor, tenderedMinor: null, changeMinor: 0 };
}

export function cashQuickAmounts(dueMinor: number, unitMinor = 100): number[] {
  const roundUp = (value: number, step: number) => Math.ceil(value / step) * step;
  const candidates = new Set<number>();
  candidates.add(dueMinor);
  candidates.add(roundUp(dueMinor, unitMinor));
  candidates.add(roundUp(dueMinor, unitMinor * 50));
  candidates.add(roundUp(dueMinor, unitMinor * 100));
  candidates.add(roundUp(dueMinor, unitMinor * 500));

  return [...candidates]
    .filter((value) => value >= dueMinor && value > 0)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

export type TenderSummaryRow = { method: PaymentMethodCode; amountMinor: number };

export function summariseTender(rows: readonly TenderSummaryRow[]): TenderSummaryRow[] {
  const grouped = new Map<PaymentMethodCode, number>();
  for (const row of rows) {
    grouped.set(row.method, (grouped.get(row.method) ?? 0) + row.amountMinor);
  }
  return [...grouped.entries()]
    .map(([method, amountMinor]) => ({ method, amountMinor }))
    .sort((a, b) => a.method.localeCompare(b.method));
}

export function shiftVariance(expectedMinor: number, countedMinor: number): number {
  return countedMinor - expectedMinor;
}

export function varianceLabel(varianceMinor: number, unitMinor = 100): string {
  if (varianceMinor === 0) return "Balanced";
  const amount = Math.abs(varianceMinor / unitMinor).toFixed(2).replace(/\.00$/, "");
  return varianceMinor > 0 ? `Over by ${amount}` : `Short by ${amount}`;
}

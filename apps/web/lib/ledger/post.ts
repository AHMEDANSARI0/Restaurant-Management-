/**
 * Phase 54 (M5a) — kis waqia se kaun si journal lines banti hain (pure logic, koi I/O nahi).
 *
 * Rule: har entry balanced honi chahiye. Yeh functions balance **banate** hain aur
 * `assertBalanced` se dobara check hoti hain — server bhi wahi check dobara lagata hai,
 * is liye UI/screen se paisa ghalat nahi ja sakta.
 */

import { ACCOUNTS, type AccountKey } from "@/lib/ledger/accounts";

export type JournalLineInput = {
  code: string;
  debitMinor?: number;
  creditMinor?: number;
  memo?: string;
};

export type JournalSource =
  | "sale"
  | "payment"
  | "refund"
  | "credit_note"
  | "expense"
  | "paid_in"
  | "paid_out"
  | "rounding"
  | "tip"
  | "day_close"
  | "opening"
  | "correction";

export type JournalEntryInput = {
  entryDate: string;
  source: JournalSource;
  sourceId: string | null;
  memo?: string;
  lines: JournalLineInput[];
};

export class LedgerRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerRuleError";
  }
}

function debit(key: AccountKey, amountMinor: number, memo?: string): JournalLineInput {
  if (amountMinor < 0) throw new LedgerRuleError("negative_debit");
  return { code: ACCOUNTS[key].code, debitMinor: amountMinor, memo };
}

function credit(key: AccountKey, amountMinor: number, memo?: string): JournalLineInput {
  if (amountMinor < 0) throw new LedgerRuleError("negative_credit");
  return { code: ACCOUNTS[key].code, creditMinor: amountMinor, memo };
}

/** Zero lines entry mein nahi jatin (ledger saaf rehta hai). */
function compact(lines: readonly JournalLineInput[]): JournalLineInput[] {
  return lines.filter((line) => (line.debitMinor ?? 0) > 0 || (line.creditMinor ?? 0) > 0);
}

export function totals(lines: readonly JournalLineInput[]): { debitMinor: number; creditMinor: number } {
  let debitMinor = 0;
  let creditMinor = 0;
  for (const line of lines) {
    debitMinor += line.debitMinor ?? 0;
    creditMinor += line.creditMinor ?? 0;
  }
  return { debitMinor, creditMinor };
}

export function assertBalanced(lines: readonly JournalLineInput[]): void {
  const { debitMinor, creditMinor } = totals(lines);
  if (debitMinor === 0 && creditMinor === 0) throw new LedgerRuleError("empty_entry");
  if (debitMinor !== creditMinor) {
    throw new LedgerRuleError(`unbalanced: debit ${debitMinor} vs credit ${creditMinor}`);
  }
}

/**
 * Sale ka posting.
 *
 * Billing engine ke numbers: subtotal (tax ke baghair), discount, service charge, tax, tip,
 * rounding aur total. Debit cash/udhaar; credit sales/service/tax/tip; discount aur refund
 * alag expense line mein — is liye sales ka gross saaf dikhta hai.
 */
export function saleEntry(input: {
  entryDate: string;
  orderId: string;
  totalMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  tipMinor: number;
  roundingMinor: number;
  paidTo: "cash" | "bank" | "receivable";
  memo?: string;
}): JournalEntryInput {
  const paidKey: AccountKey =
    input.paidTo === "cash" ? "cash" : input.paidTo === "bank" ? "bank" : "receivable";

  const lines = compact([
    debit(paidKey, input.totalMinor, "bill received"),
    debit("discounts", input.discountMinor, "discount given"),
    credit("sales", input.subtotalMinor, "sales"),
    credit("serviceIncome", input.serviceChargeMinor, "service charge"),
    credit("taxPayable", input.taxMinor, "tax collected"),
    credit("tipsPayable", input.tipMinor, "tips"),
    ...(input.roundingMinor >= 0
      ? [credit("rounding", input.roundingMinor, "rounding gain")]
      : [debit("rounding", -input.roundingMinor, "rounding loss")]),
  ]);

  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "sale", sourceId: input.orderId, memo: input.memo, lines };
}

/** Shift band karne par drawer ka cash bank mein — sirf movement, koi sale nahi. */
export function paidInEntry(input: { entryDate: string; id: string; amountMinor: number; memo?: string }): JournalEntryInput {
  const lines = compact([debit("cash", input.amountMinor, input.memo), credit("equity", input.amountMinor, input.memo)]);
  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "paid_in", sourceId: input.id, memo: input.memo, lines };
}

export function paidOutEntry(input: { entryDate: string; id: string; amountMinor: number; memo?: string }): JournalEntryInput {
  const lines = compact([debit("expenses", input.amountMinor, input.memo), credit("cash", input.amountMinor, input.memo)]);
  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "paid_out", sourceId: input.id, memo: input.memo, lines };
}

/** Kharcha (kiraya, bijli): expense debit, cash/bank/payable credit. */
export function expenseEntry(input: {
  entryDate: string;
  id: string;
  amountMinor: number;
  paidFrom: "cash" | "bank" | "payable";
  memo?: string;
}): JournalEntryInput {
  const creditKey: AccountKey = input.paidFrom === "cash" ? "cash" : input.paidFrom === "bank" ? "bank" : "payable";
  const lines = compact([debit("expenses", input.amountMinor, input.memo), credit(creditKey, input.amountMinor, input.memo)]);
  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "expense", sourceId: input.id, memo: input.memo, lines };
}

/**
 * Refund / credit note: paid bill wapas.
 * Cash wapas gaya to cash credit, warna udhaar (customer credit) credit.
 */
export function refundEntry(input: {
  entryDate: string;
  id: string;
  amountMinor: number;
  refundedTo: "cash" | "bank" | "credit";
  memo?: string;
}): JournalEntryInput {
  const creditKey: AccountKey =
    input.refundedTo === "cash" ? "cash" : input.refundedTo === "bank" ? "bank" : "receivable";
  const lines = compact([
    debit("refunds", input.amountMinor, input.memo),
    credit(creditKey, input.amountMinor, input.memo),
  ]);
  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "refund", sourceId: input.id, memo: input.memo, lines };
}

/** Din band: cash drawer ka counted vs expected farq rounding/expense mein. */
export function dayCloseEntry(input: {
  entryDate: string;
  id: string;
  differenceMinor: number;
  memo?: string;
}): JournalEntryInput | null {
  if (input.differenceMinor === 0) return null;
  const lines =
    input.differenceMinor > 0
      ? compact([debit("cash", input.differenceMinor, "drawer surplus"), credit("rounding", input.differenceMinor, "drawer surplus")])
      : compact([debit("rounding", -input.differenceMinor, "drawer short"), credit("cash", -input.differenceMinor, "drawer short")]);
  assertBalanced(lines);
  return { entryDate: input.entryDate, source: "day_close", sourceId: input.id, memo: input.memo, lines };
}

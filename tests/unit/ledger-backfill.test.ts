import { describe, expect, it } from "vitest";
import { expenseLines, refundLines, saleLines } from "../../scripts/ledger-backfill.mjs";

/**
 * Phase 55 — backfill ka hisaab.
 *
 * Purane orders ledger mein daalne wale lines wahi rules follow karte hain jo
 * app ke `lib/ledger/post.ts` mein hain. Yahan sirf ye pakka hota hai ke har
 * entry balanced ho aur paisa kahin gum na ho.
 */

const order = {
  total_minor: 113_000,
  subtotal_minor: 100_000,
  discount_minor: 10_000,
  service_charge_minor: 5_000,
  tax_minor: 16_000,
  tip_minor: 2_000,
  rounding_minor: 0,
  paid_cash_minor: 113_000,
  paid_bank_minor: 0,
};

function totals(lines: { debit_minor: number; credit_minor: number }[]) {
  return lines.reduce(
    (acc, line) => ({ debit: acc.debit + line.debit_minor, credit: acc.credit + line.credit_minor }),
    { debit: 0, credit: 0 },
  );
}

describe("backfill sale lines", () => {
  it("poora paid order: cash debit, sales/tax/tip credit, discount alag", () => {
    const lines = saleLines(order);
    expect(lines).not.toBeNull();
    const sums = totals(lines!);
    expect(sums.debit).toBe(sums.credit);
    expect(sums.debit).toBe(123_000); // total + discount
    expect(lines!.find((line) => line.code === "1000")?.debit_minor).toBe(113_000);
    expect(lines!.find((line) => line.code === "2100")?.credit_minor).toBe(16_000);
  });

  it("aadha paid order: baqi receivable", () => {
    const lines = saleLines({ ...order, paid_cash_minor: 50_000, paid_bank_minor: 0 });
    const receivable = lines!.find((line) => line.code === "1100");
    expect(receivable?.debit_minor).toBe(63_000);
    expect(receivable?.memo).toContain("udhaar");
    const sums = totals(lines!);
    expect(sums.debit).toBe(sums.credit);
  });

  it("negative rounding debit banta hai (kabhi credit nahi)", () => {
    const lines = saleLines({ ...order, rounding_minor: -3, total_minor: 112_997, paid_cash_minor: 112_997, paid_bank_minor: 0 });
    const rounding = lines!.find((line) => line.code === "5200");
    expect(rounding?.debit_minor).toBe(3);
    const sums = totals(lines!);
    expect(sums.debit).toBe(sums.credit);
  });

  it("khali order (0 total) skip hota hai", () => {
    expect(saleLines({ ...order, total_minor: 0, subtotal_minor: 0, discount_minor: 0, service_charge_minor: 0, tax_minor: 0, tip_minor: 0, paid_cash_minor: 0, paid_bank_minor: 0 })).toBeNull();
  });
});

describe("backfill refund + expense lines", () => {
  it("cash refund: refunds debit, cash credit", () => {
    const lines = refundLines({ amount_minor: 20_000, method_code: "cash" });
    expect(lines).not.toBeNull();
    expect(totals(lines!).debit).toBe(totals(lines!).credit);
    expect(lines!.find((line) => line.code === "1000")?.credit_minor).toBe(20_000);
  });

  it("card refund bank se jata hai", () => {
    const lines = refundLines({ amount_minor: 5_000, method_code: "card" });
    expect(lines!.find((line) => line.code === "1010")?.credit_minor).toBe(5_000);
  });

  it("expense: category ka naam memo mein, cash se paid", () => {
    const lines = expenseLines({ amount_minor: 30_000, paid_via: "cash", category: "rent" });
    expect(totals(lines!).debit).toBe(30_000);
    expect(lines![0].memo).toContain("rent");
    expect(lines!.find((line) => line.code === "1000")?.credit_minor).toBe(30_000);
  });

  it("expense jo abhi paid nahi: payable credit", () => {
    const lines = expenseLines({ amount_minor: 12_000, paid_via: "other", category: "supplies" });
    expect(lines!.find((line) => line.code === "2000")?.credit_minor).toBe(12_000);
  });

  it("0 amount par null", () => {
    expect(refundLines({ amount_minor: 0, method_code: "cash" })).toBeNull();
    expect(expenseLines({ amount_minor: 0, paid_via: "cash" })).toBeNull();
  });
});

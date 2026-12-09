import { describe, expect, it } from "vitest";
import { computeOrderV2, type BillingSettings } from "@restaurant/billing";
import { ACCOUNTS, CHART, accountCode } from "../../apps/web/lib/ledger/accounts";
import {
  LedgerRuleError,
  assertBalanced,
  dayCloseEntry,
  expenseEntry,
  paidInEntry,
  paidOutEntry,
  refundEntry,
  saleEntry,
  totals,
} from "../../apps/web/lib/ledger/post";

const settings: BillingSettings = {
  taxComputation: "per_line",
  roundingUnitMinor: 100,
  roundingScope: "all_tenders",
};

describe("chart of accounts", () => {
  it("har code unique hai aur standard ranges mein", () => {
    const codes = CHART.map((account) => account.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const account of CHART) {
      expect(account.code).toMatch(/^[1-5]\d{3}$/);
      expect(account.name.length).toBeGreaterThan(2);
    }
  });

  it("kinds sahi hain (asset/liability/equity/income/expense)", () => {
    expect(ACCOUNTS.cash.kind).toBe("asset");
    expect(ACCOUNTS.taxPayable.kind).toBe("liability");
    expect(ACCOUNTS.sales.kind).toBe("income");
    expect(ACCOUNTS.expenses.kind).toBe("expense");
    expect(accountCode("rounding")).toBe("5200");
  });
});

describe("balance rules", () => {
  it("barabar lines guzar jati hain", () => {
    expect(() =>
      assertBalanced([
        { code: "1000", debitMinor: 5000 },
        { code: "4000", creditMinor: 5000 },
      ]),
    ).not.toThrow();
  });

  it("unbalanced aur khaali entry mana", () => {
    expect(() =>
      assertBalanced([
        { code: "1000", debitMinor: 5000 },
        { code: "4000", creditMinor: 4000 },
      ]),
    ).toThrow(/unbalanced/);
    expect(() => assertBalanced([])).toThrow(/empty_entry/);
  });

  it("negative amounts mana", () => {
    expect(() =>
      saleEntry({
        entryDate: "2026-12-09",
        orderId: "o1",
        totalMinor: -100,
        subtotalMinor: 0,
        discountMinor: 0,
        serviceChargeMinor: 0,
        taxMinor: 0,
        tipMinor: 0,
        roundingMinor: 0,
        paidTo: "cash",
      }),
    ).toThrow(LedgerRuleError);
  });
});

describe("sale posting", () => {
  it("simple bill: cash debit, sales credit", () => {
    const entry = saleEntry({
      entryDate: "2026-12-09",
      orderId: "o1",
      totalMinor: 100000,
      subtotalMinor: 100000,
      discountMinor: 0,
      serviceChargeMinor: 0,
      taxMinor: 0,
      tipMinor: 0,
      roundingMinor: 0,
      paidTo: "cash",
    });

    expect(entry.source).toBe("sale");
    expect(entry.sourceId).toBe("o1");
    expect(totals(entry.lines)).toEqual({ debitMinor: 100000, creditMinor: 100000 });
  });

  it("discount, service, tax aur tip sab apni jagah", () => {
    const entry = saleEntry({
      entryDate: "2026-12-09",
      orderId: "o2",
      totalMinor: 112000,
      subtotalMinor: 100000,
      discountMinor: 10000,
      serviceChargeMinor: 5000,
      taxMinor: 16000,
      tipMinor: 1000,
      roundingMinor: 0,
      paidTo: "cash",
    });

    const byCode = new Map(entry.lines.map((line) => [line.code, line]));
    expect(byCode.get(ACCOUNTS.discounts.code)?.debitMinor).toBe(10000);
    expect(byCode.get(ACCOUNTS.sales.code)?.creditMinor).toBe(100000);
    expect(byCode.get(ACCOUNTS.taxPayable.code)?.creditMinor).toBe(16000);
    expect(byCode.get(ACCOUNTS.tipsPayable.code)?.creditMinor).toBe(1000);
    expect(totals(entry.lines).debitMinor).toBe(totals(entry.lines).creditMinor);
  });

  it("rounding gain credit, rounding loss debit", () => {
    const gain = saleEntry({
      entryDate: "2026-12-09",
      orderId: "o3",
      totalMinor: 100050,
      subtotalMinor: 100000,
      discountMinor: 0,
      serviceChargeMinor: 0,
      taxMinor: 0,
      tipMinor: 0,
      roundingMinor: 50,
      paidTo: "cash",
    });
    expect(gain.lines.find((line) => line.code === "5200")?.creditMinor).toBe(50);

    const loss = saleEntry({
      entryDate: "2026-12-09",
      orderId: "o4",
      totalMinor: 99950,
      subtotalMinor: 100000,
      discountMinor: 0,
      serviceChargeMinor: 0,
      taxMinor: 0,
      tipMinor: 0,
      roundingMinor: -50,
      paidTo: "cash",
    });
    expect(loss.lines.find((line) => line.code === "5200")?.debitMinor).toBe(50);
    expect(totals(loss.lines).debitMinor).toBe(totals(loss.lines).creditMinor);
  });

  it("udhaar (khata) par bill receivable mein jata hai", () => {
    const entry = saleEntry({
      entryDate: "2026-12-09",
      orderId: "o5",
      totalMinor: 50000,
      subtotalMinor: 50000,
      discountMinor: 0,
      serviceChargeMinor: 0,
      taxMinor: 0,
      tipMinor: 0,
      roundingMinor: 0,
      paidTo: "receivable",
    });
    expect(entry.lines.find((line) => line.code === ACCOUNTS.receivable.code)?.debitMinor).toBe(50000);
  });

  it("asli billing engine ke numbers se entry balanced banti hai", () => {
    const result = computeOrderV2({
      lines: [
        { itemId: "a", name: "Karahi", unitPriceMinor: 120000, quantityMilli: 1000, tax: { rateId: "gst", name: "GST", rateBps: 1600, mode: "exclusive" } },
        { itemId: "b", name: "Naan", unitPriceMinor: 8000, quantityMilli: 3000, tax: { rateId: "gst", name: "GST", rateBps: 1600, mode: "exclusive" } },
      ],
      orderType: "takeaway",
      settings,
    });

    const entry = saleEntry({
      entryDate: "2026-12-09",
      orderId: "engine-1",
      totalMinor: result.totalMinor,
      subtotalMinor: result.subtotalMinor,
      discountMinor: result.discountMinor,
      serviceChargeMinor: result.serviceChargeMinor,
      taxMinor: result.taxMinor,
      tipMinor: result.tipMinor,
      roundingMinor: result.roundingMinor,
      paidTo: "cash",
    });

    const { debitMinor, creditMinor } = totals(entry.lines);
    expect(debitMinor).toBe(creditMinor);
    // Cash exactly itna aaya jitna bill tha
    expect(entry.lines.find((line) => line.code === "1000")?.debitMinor).toBe(result.totalMinor);
  });
});

describe("baqi waqiaat", () => {
  it("kharcha cash/bank/payable se", () => {
    const cash = expenseEntry({ entryDate: "2026-12-09", id: "e1", amountMinor: 25000, paidFrom: "cash" });
    expect(cash.lines).toEqual([
      { code: "5100", debitMinor: 25000, memo: undefined },
      { code: "1000", creditMinor: 25000, memo: undefined },
    ]);

    const payable = expenseEntry({ entryDate: "2026-12-09", id: "e2", amountMinor: 25000, paidFrom: "payable" });
    expect(payable.lines.find((line) => line.code === "2000")?.creditMinor).toBe(25000);
  });

  it("refund cash, bank ya credit note", () => {
    const cash = refundEntry({ entryDate: "2026-12-09", id: "r1", amountMinor: 5000, refundedTo: "cash" });
    expect(totals(cash.lines)).toEqual({ debitMinor: 5000, creditMinor: 5000 });
    expect(cash.lines.find((line) => line.code === "1000")?.creditMinor).toBe(5000);

    const credit = refundEntry({ entryDate: "2026-12-09", id: "r2", amountMinor: 5000, refundedTo: "credit" });
    expect(credit.lines.find((line) => line.code === "1100")?.creditMinor).toBe(5000);
  });

  it("paid in/out drawer aur expense ke darmiyan", () => {
    expect(paidInEntry({ entryDate: "2026-12-09", id: "p1", amountMinor: 100000 }).lines).toEqual([
      { code: "1000", debitMinor: 100000, memo: undefined },
      { code: "3000", creditMinor: 100000, memo: undefined },
    ]);
    expect(paidOutEntry({ entryDate: "2026-12-09", id: "p2", amountMinor: 100000 }).lines).toEqual([
      { code: "5100", debitMinor: 100000, memo: undefined },
      { code: "1000", creditMinor: 100000, memo: undefined },
    ]);
  });

  it("day close: farq zero ho to entry nahi, surplus/short par entry", () => {
    expect(dayCloseEntry({ entryDate: "2026-12-09", id: "d1", differenceMinor: 0 })).toBeNull();

    const surplus = dayCloseEntry({ entryDate: "2026-12-09", id: "d2", differenceMinor: 200 });
    expect(surplus?.lines.find((line) => line.code === "1000")?.debitMinor).toBe(200);

    const short = dayCloseEntry({ entryDate: "2026-12-09", id: "d3", differenceMinor: -300 });
    expect(short?.lines.find((line) => line.code === "1000")?.creditMinor).toBe(300);
    expect(totals(short?.lines ?? []).debitMinor).toBe(300);
  });
});

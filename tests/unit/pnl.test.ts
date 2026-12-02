import { describe, expect, it } from "vitest";
import {
  clampRange,
  formatBps,
  lastNDays,
  marginBps,
  monthRange,
  parseAmountToMinor,
  periodLabel,
  pnlLines,
  profitTone,
  toPnlView,
} from "@/lib/expenses/format";
import { categoryLabel, isExpenseCategory, paidViaLabel } from "@/lib/expenses/constants";
import { expensesTotal } from "@/lib/expenses/data";
import { translate, type Translate } from "@/lib/i18n";

const en: Translate = (source, vars) => translate("en", source, vars);

describe("parseAmountToMinor — user ka likha amount", () => {
  it("simple, decimal aur comma wale amounts", () => {
    expect(parseAmountToMinor("1250")).toBe(125000);
    expect(parseAmountToMinor("1250.5")).toBe(125050);
    expect(parseAmountToMinor("1250.50")).toBe(125050);
    expect(parseAmountToMinor("1,250.50")).toBe(125050);
    expect(parseAmountToMinor("Rs 500")).toBe(50000);
    expect(parseAmountToMinor(" 99.99 ")).toBe(9999);
  });

  it("ghalat values par null", () => {
    expect(parseAmountToMinor("")).toBeNull();
    expect(parseAmountToMinor("0")).toBeNull();
    expect(parseAmountToMinor("-100")).toBeNull();
    expect(parseAmountToMinor("abc")).toBeNull();
    expect(parseAmountToMinor("12.345")).toBeNull();
    expect(parseAmountToMinor("1.2.3")).toBeNull();
    expect(parseAmountToMinor("1000000001")).toBeNull();
  });
});

describe("date ranges", () => {
  it("monthRange pehla aur aakhri din deta hai (leap year bhi)", () => {
    expect(monthRange("2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2026-04-30")).toEqual({ from: "2026-04-01", to: "2026-04-30" });
  });

  it("lastNDays aaj ko shamil karta hai", () => {
    expect(lastNDays("2026-12-01", 1)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(lastNDays("2026-12-01", 7)).toEqual({ from: "2026-11-25", to: "2026-12-01" });
    expect(lastNDays("2026-03-01", 30)).toEqual({ from: "2026-01-31", to: "2026-03-01" });
  });

  it("clampRange ulti range theek karta hai aur 366 din par rokta hai", () => {
    expect(clampRange({ from: "2026-12-31", to: "2026-12-01" }, "2026-12-15")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    const wide = clampRange({ from: "2020-01-01", to: "2026-12-31" }, "2026-12-31");
    expect(wide.to).toBe("2026-12-31");
    expect(wide.from).toBe("2025-12-31");
  });

  it("galat date par default month", () => {
    expect(clampRange({ from: "31-12-2026", to: "kuch" }, "2026-12-15")).toEqual({
      from: "2026-12-01",
      to: "2026-12-15",
    });
  });

  it("periodLabel padhne layak hota hai", () => {
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-31" })).toBe("1 Dec 2026 – 31 Dec 2026");
  });
});

describe("margins aur formatting", () => {
  it("marginBps percentage ko basis points mein", () => {
    expect(marginBps(3000, 10000)).toBe(3000);
    expect(marginBps(0, 10000)).toBe(0);
    expect(marginBps(5000, 0)).toBe(0);
    expect(marginBps(-500, 10000)).toBe(-500);
  });

  it("formatBps", () => {
    expect(formatBps(0)).toBe("0.0%");
    expect(formatBps(1250)).toBe("12.5%");
    expect(formatBps(3333)).toBe("33.3%");
  });

  it("profitTone", () => {
    expect(profitTone(100)).toBe("good");
    expect(profitTone(0)).toBe("good");
    expect(profitTone(-1)).toBe("bad");
  });
});

describe("toPnlView — math jo UI dikhata hai", () => {
  const raw = {
    branch_id: "a1111111-1111-1111-1111-111111111111",
    from: "2026-12-01",
    to: "2026-12-31",
    orders_count: 42,
    gross_sales_minor: 500000,
    discount_minor: 20000,
    tax_minor: 45000,
    sales_minor: 480000,
    refunds_minor: 30000,
    refunds_count: 2,
    net_sales_minor: 450000,
    revenue_minor: 405000,
    food_cost_minor: 140000,
    wastage_minor: 5000,
    expenses_minor: 65000,
    expenses_count: 6,
    expenses_by_category: [
      { category: "utilities", count: 2, amount_minor: 40000 },
      { category: "gas", count: 4, amount_minor: 25000 },
    ],
    tax_rates: [{ rate_bps: 500, taxable_minor: 900000, tax_minor: 45000 }],
    daily: [{ date: "2026-12-01", orders: 10, sales_minor: 120000, refunds_minor: 0, expenses_minor: 15000 }],
  };

  it("profit khud compute karta hai (DB ke number par bharosa nahi)", () => {
    const view = toPnlView(raw);
    expect(view.grossProfitMinor).toBe(405000 - 140000);
    expect(view.netProfitMinor).toBe(405000 - 140000 - 65000);
    expect(view.netMarginBps).toBe(marginBps(200000, 405000));
    expect(view.foodCostBps).toBe(marginBps(140000, 405000));
  });

  it("nested arrays ko typed shape mein laata hai", () => {
    const view = toPnlView(raw);
    expect(view.expensesByCategory).toHaveLength(2);
    expect(view.expensesByCategory[0]).toEqual({ category: "utilities", count: 2, amountMinor: 40000 });
    expect(view.taxRates[0].rateBps).toBe(500);
    expect(view.daily[0].date).toBe("2026-12-01");
  });

  it("khali / ghalat data par crash nahi hota", () => {
    const view = toPnlView(null);
    expect(view.revenueMinor).toBe(0);
    expect(view.netProfitMinor).toBe(0);
    expect(view.expensesByCategory).toEqual([]);
    expect(view.taxRates).toEqual([]);
    expect(view.daily).toEqual([]);
    expect(view.netMarginBps).toBe(0);
  });

  it("ghalat types ko number mein coerce karta hai", () => {
    const view = toPnlView({ revenue_minor: "100000", food_cost_minor: "25000", expenses_minor: "abc" });
    expect(view.revenueMinor).toBe(100000);
    expect(view.foodCostMinor).toBe(25000);
    expect(view.expensesMinor).toBe(0);
    expect(view.netProfitMinor).toBe(75000);
  });

  it("statement lines revenue se net profit tak sahi banti hain", () => {
    const view = toPnlView(raw);
    const lines = pnlLines(view, en);
    const labels = lines.map((line) => line.label);

    expect(labels[0]).toBe("Gross sales (before discount)");
    expect(labels[labels.length - 1]).toBe("Net profit");

    const netRevenue = lines.find((line) => line.label === "Net revenue");
    expect(netRevenue?.amountMinor).toBe(view.revenueMinor);

    const netProfit = lines.find((line) => line.label === "Net profit");
    expect(netProfit?.amountMinor).toBe(view.netProfitMinor);
    expect(netProfit?.kind).toBe("profit");

    // cost lines negative dikhti hain
    for (const line of lines.filter((row) => row.kind === "cost")) {
      expect(line.amountMinor).toBeLessThanOrEqual(0);
    }
  });
});

describe("categories aur list totals", () => {
  it("category labels", () => {
    expect(categoryLabel("utilities")).toBe("Bijli / pani");
    expect(categoryLabel("unknown-thing")).toBe("unknown-thing");
    expect(paidViaLabel("bank")).toBe("Bank transfer (IBFT)");
    expect(isExpenseCategory("gas")).toBe(true);
    expect(isExpenseCategory("bribery")).toBe(false);
  });

  it("expensesTotal sirf posted entries ginta hai", () => {
    const total = expensesTotal([
      { id: "1", category: "gas", amountMinor: 1000, spentOn: "2026-12-01", paidVia: "cash", vendor: null, note: null, status: "posted", voidReason: null, createdAt: "" },
      { id: "2", category: "gas", amountMinor: 500, spentOn: "2026-12-01", paidVia: "cash", vendor: null, note: null, status: "voided", voidReason: "galat", createdAt: "" },
      { id: "3", category: "rent", amountMinor: 2500, spentOn: "2026-12-02", paidVia: "bank", vendor: null, note: null, status: "posted", voidReason: null, createdAt: "" },
    ]);
    expect(total).toBe(3500);
  });
});

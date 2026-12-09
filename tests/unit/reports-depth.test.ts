import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REPORTS,
  REPORT_KINDS,
  cellText,
  isReportKind,
  reportCsv,
  reportDefinition,
  reportFilename,
  reportTotals,
} from "../../apps/web/lib/reports/kinds";
import { distributePool, poolBalances, weightForRole, ROLE_WEIGHTS_BPS } from "../../apps/web/lib/reports/tip-pool";
import {
  drawerExpectedMinor,
  drawerVerdict,
  parseXz,
  varianceMinor,
  xzCsv,
  xzFilename,
} from "../../apps/web/lib/reports/xz";
import { parsePl } from "../../apps/web/lib/ledger/pl";

/**
 * Phase 55 — reports ka pehra (pure hissa).
 *
 * Yahan wo cheezein test hoti hain jo DB ke baghair ho sakti hain: CSV, totals,
 * tip pool ka bantwara aur X/Z ka drawer hisaab. SQL ka "totals = raw data"
 * check `tests/security/reports_depth.sql` mein hai.
 */

describe("report kinds", () => {
  it("gyaarah reports hain aur sab ke kind alag hain", () => {
    expect(REPORTS).toHaveLength(11);
    expect(new Set(REPORT_KINDS).size).toBe(11);
  });

  it("har report ke columns ka key alag hai", () => {
    for (const report of REPORTS) {
      const keys = report.columns.map((column) => column.key);
      expect(new Set(keys).size, `${report.kind} mein duplicate column`).toBe(keys.length);
      expect(report.columns.length, `${report.kind} mein column nahi`).toBeGreaterThan(1);
    }
  });

  it("anjaan kind null deta hai, jaanay wala object", () => {
    expect(reportDefinition("bakwas")).toBeNull();
    expect(reportDefinition("items")?.title).toBe("Items sold");
    expect(isReportKind("items")).toBe(true);
    expect(isReportKind("bakwas")).toBe(false);
  });

  it("har label aur hint ui.json mein en + ur ke saath mojood hai", () => {
    const ui = JSON.parse(
      readFileSync(join(__dirname, "../../apps/web/messages/ui.json"), "utf8"),
    ) as Record<string, { en: string; ur: string }>;

    const missing: string[] = [];
    for (const report of REPORTS) {
      for (const text of [report.title, report.hint, ...report.columns.map((column) => column.label)]) {
        const entry = ui[text];
        if (!entry) missing.push(`${report.kind}: ${text}`);
        else if (!entry.en?.trim() || !entry.ur?.trim()) missing.push(`${report.kind}: ${text} adhoora`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("cellText", () => {
  it("money minor units se major units mein aata hai", () => {
    const column = { key: "net_minor", label: "Net", type: "money" as const };
    expect(cellText(column, { net_minor: 123_456 })).toBe("1234.56");
    expect(cellText(column, { net_minor: -5 })).toBe("-0.05");
    expect(cellText(column, { net_minor: 0 })).toBe("0.00");
  });

  it("JPY (exponent 0) par decimal nahi", () => {
    const column = { key: "net_minor", label: "Net", type: "money" as const };
    expect(cellText(column, { net_minor: 1234 }, 0)).toBe("1234");
  });

  it("qty milli se 3 decimal, int se poora number", () => {
    expect(cellText({ key: "quantity_milli", label: "Qty", type: "qty" }, { quantity_milli: 2_500 })).toBe("2.500");
    expect(cellText({ key: "orders", label: "Orders", type: "int" }, { orders: "12" })).toBe("12");
  });

  it("khali value khali string (crash nahi)", () => {
    expect(cellText({ key: "name", label: "Item", type: "text" }, { name: null })).toBe("");
    expect(cellText({ key: "name", label: "Item", type: "text" }, {})).toBe("");
  });
});

describe("reportTotals + reportCsv", () => {
  const items = reportDefinition("items");
  if (!items) throw new Error("items report nahi mili");

  const rows = [
    { name: "Biryani", quantity_milli: 2_000, gross_minor: 90_000, discount_minor: 0, net_minor: 90_000 },
    { name: "Naan", quantity_milli: 4_000, gross_minor: 8_000, discount_minor: 1_000, net_minor: 7_000 },
  ];

  it("sirf sum wale columns jama hote hain", () => {
    const totals = reportTotals(items, rows);
    expect(totals.count).toBe(2);
    expect(totals.sums.gross_minor).toBe(98_000);
    expect(totals.sums.net_minor).toBe(97_000);
    expect(totals.sums.quantity_milli).toBe(6_000);
    expect(totals.sums.name).toBeUndefined();
  });

  it("CSV mein header, rows aur TOTAL row hoti hai", () => {
    const csv = reportCsv(items, rows);
    const lines = csv.trimEnd().split("\n");
    expect(lines[0]).toBe("Item,Qty,Gross,Discount,Net");
    expect(lines[1]).toBe("Biryani,2.000,900.00,0.00,900.00");
    expect(lines).toHaveLength(4);
    expect(lines[3]).toContain("TOTAL (2)");
    expect(lines[3]).toContain("980.00");
  });

  it("ek hi row ho to TOTAL row nahi lagti", () => {
    const csv = reportCsv(items, [rows[0]]);
    expect(csv.trimEnd().split("\n")).toHaveLength(2);
  });

  it("comma wale naam quote hote hain", () => {
    const csv = reportCsv(items, [{ name: "Biryani, extra", quantity_milli: 1_000, gross_minor: 1, discount_minor: 0, net_minor: 1 }]);
    expect(csv.split("\n")[1].startsWith('"Biryani, extra"')).toBe(true);
  });

  it("file ka naam kind aur range batata hai", () => {
    expect(reportFilename("sales_daily", "2026-11-01", "2026-11-30")).toBe("sales_daily-2026-11-01-to-2026-11-30.csv");
  });
});

describe("tip pool", () => {
  it("role ke hisaab se weight", () => {
    expect(weightForRole("waiter")).toBe(ROLE_WEIGHTS_BPS.waiter);
    expect(weightForRole("Waiter")).toBe(5_000);
    expect(weightForRole("manager")).toBe(1_000);
  });

  it("pool bilkul total ke barabar bantta hai (ek paisa bhi gum nahi)", () => {
    const entries = [
      { id: "a", name: "Ali", role: "waiter", tipMinor: 1_000 },
      { id: "b", name: "Bilal", role: "cashier", tipMinor: 2_000 },
      { id: "c", name: "Nadir", role: "kitchen", tipMinor: 500 },
    ];
    const shares = distributePool(entries, 10_001);
    expect(poolBalances(shares, 10_001)).toBe(true);
    expect(shares.reduce((sum, share) => sum + share.shareMinor, 0)).toBe(10_001);
  });

  it("weights ke mutabiq baray hisse baray hain", () => {
    const entries = [
      { id: "w", name: "Waiter", role: "waiter", tipMinor: 0 },
      { id: "k", name: "Kitchen", role: "kitchen", tipMinor: 0 },
    ];
    const shares = distributePool(entries, 10_000);
    const waiter = shares.find((share) => share.id === "w");
    const kitchen = shares.find((share) => share.id === "k");
    expect(waiter?.shareMinor).toBe(7_692);
    expect(kitchen?.shareMinor).toBe(2_308);
  });

  it("total 0 ho to sab 0 (koi negative nahi)", () => {
    const shares = distributePool([{ id: "a", name: "A", role: "waiter", tipMinor: 0 }], 0);
    expect(shares[0].shareMinor).toBe(0);
  });

  it("khali list par khali jawab", () => {
    expect(distributePool([], 5_000)).toEqual([]);
  });

  it("sab weights 0 hon to barabar bantta hai", () => {
    const shares = distributePool(
      [
        { id: "a", name: "A", role: "x", tipMinor: 0 },
        { id: "b", name: "B", role: "x", tipMinor: 0 },
      ],
      101,
      () => 0,
    );
    expect(shares[0].shareMinor + shares[1].shareMinor).toBe(101);
  });
});

describe("X / Z", () => {
  it("drawer = float + cash - cash refund", () => {
    expect(drawerExpectedMinor({ openingFloatMinor: 5_000, cashSalesMinor: 113_000, cashRefundsMinor: 20_000 })).toBe(98_000);
  });

  it("variance aur verdict", () => {
    expect(varianceMinor(98_000, 98_000)).toBe(0);
    expect(drawerVerdict(0)).toBe("balanced");
    expect(drawerVerdict(-500)).toBe("short");
    expect(drawerVerdict(1)).toBe("over");
  });

  it("SQL ke jsonb ko samajhta hai", () => {
    const report = parseXz({
      kind: "z",
      business_date: "2026-12-01",
      branch_id: "b1",
      summary: { orders: "2", net_minor: "171000", avg_ticket_minor: "85500", refund_minor: "20000" },
      payments: [{ method_code: "cash", count: 1, amount_minor: 113_000 }],
      cash_sales_minor: 113_000,
      cash_refunds_minor: 20_000,
      drawer_expected_minor: 93_000,
      voids_count: 1,
      closed: true,
      cash_counted_minor: 93_500,
      variance_minor: 500,
    });

    expect(report.kind).toBe("z");
    expect(report.orders).toBe(2);
    expect(report.netMinor).toBe(171_000);
    expect(report.payments).toHaveLength(1);
    expect(report.closed).toBe(true);
    expect(drawerVerdict(report.varianceMinor)).toBe("over");
  });

  it("ghalat shape par crash nahi (defaults)", () => {
    const report = parseXz(null);
    expect(report.kind).toBe("x");
    expect(report.netMinor).toBe(0);
    expect(report.payments).toEqual([]);
    expect(report.closed).toBe(false);
  });

  it("CSV mein drawer ka hissa bhi aata hai", () => {
    const report = parseXz({ kind: "x", business_date: "2026-12-01", net_minor: 0, drawer_expected_minor: 93_000 });
    const csv = xzCsv(report);
    expect(csv).toContain("Report,X");
    expect(csv).toContain("Drawer expected,930.00");
    expect(csv).toContain("Verdict,balanced");
    expect(xzFilename(report)).toBe("x-report-2026-12-01.csv");
  });
});

describe("ledger P&L parse", () => {
  it("lines ko typed banata hai aur anjaan line chhorta hai", () => {
    const pl = parsePl({
      revenue_minor: 100_000,
      expenses_minor: 30_000,
      net_minor: 70_000,
      lines: [
        { line: "revenue", amount_minor: 100_000 },
        { line: "expenses", amount_minor: -30_000 },
        { line: "bakwas", amount_minor: 5 },
      ],
    });

    expect(pl.revenueMinor).toBe(100_000);
    expect(pl.netMinor).toBe(70_000);
    expect(pl.lines.map((line) => line.line)).toEqual(["revenue", "expenses"]);
  });

  it("khali jawab par 0", () => {
    const pl = parsePl({});
    expect(pl.lines).toEqual([]);
    expect(pl.netMinor).toBe(0);
  });
});

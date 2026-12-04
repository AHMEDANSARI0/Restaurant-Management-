import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  LEDGER_CSV_HEADER,
  LEDGER_KINDS,
  MAX_PERIOD_DAYS,
  coversDate,
  dayCount,
  groupByDay,
  isIsoDate,
  kindLabelKey,
  ledgerCsvRows,
  ledgerTotals,
  parseLedgerRow,
  periodLabel,
  signedMinor,
  sortLedger,
  validatePeriod,
  type LedgerRow,
} from "../../apps/web/lib/accounting/ledger";

const TODAY = "2026-03-31";

function row(overrides: Partial<LedgerRow> = {}): LedgerRow {
  return {
    entryDate: "2026-03-10",
    kind: "payment",
    reference: "cash",
    party: "12",
    inMinor: 50_000,
    outMinor: 0,
    isCash: true,
    ...overrides,
  };
}

describe("accounting — period ki jaanch", () => {
  it("tareekh ka format aur asli din", () => {
    expect(isIsoDate("2026-03-01")).toBe(true);
    expect(isIsoDate("2026-3-1")).toBe(false);
    expect(isIsoDate("han")).toBe(false);
  });

  it("din ginti (shuru aur aakhir dono shamil)", () => {
    expect(dayCount("2026-03-01", "2026-03-01")).toBe(1);
    expect(dayCount("2026-03-01", "2026-03-31")).toBe(31);
    expect(dayCount("2026-02-01", "2026-02-28")).toBe(28);
  });

  it("theek period qabool", () => {
    expect(validatePeriod({ start: "2026-03-01", end: "2026-03-31", today: TODAY })).toBeNull();
    expect(validatePeriod({ start: TODAY, end: TODAY, today: TODAY })).toBeNull();
  });

  it("ulta, future aur bohat lamba period mana", () => {
    expect(validatePeriod({ start: "2026-03-31", end: "2026-03-01", today: TODAY })).toBe("order");
    expect(validatePeriod({ start: "2026-03-01", end: "2026-04-05", today: TODAY })).toBe("future");
    expect(validatePeriod({ start: "2024-01-01", end: TODAY, today: TODAY })).toBe("too_long");
    expect(validatePeriod({ start: "xx", end: TODAY, today: TODAY })).toBe("dates");
    expect(MAX_PERIOD_DAYS).toBeGreaterThan(366);
  });

  it("label aur date coverage", () => {
    expect(periodLabel("2026-03-01", "2026-03-31")).toBe("2026-03-01 → 2026-03-31");
    expect(coversDate("2026-03-01", "2026-03-31", "2026-03-31")).toBe(true);
    expect(coversDate("2026-03-01", "2026-03-31", "2026-04-01")).toBe(false);
  });
});

describe("accounting — cash book ka hisaab", () => {
  it("sale accrual hai, cash nahi", () => {
    const totals = ledgerTotals([
      row({ kind: "sale", inMinor: 100_000, isCash: false }),
      row({ kind: "payment", inMinor: 60_000, isCash: true }),
    ]);

    expect(totals.salesMinor).toBe(100_000);
    expect(totals.cashInMinor).toBe(60_000);
    expect(totals.netCashMinor).toBe(60_000);
    expect(totals.rows).toBe(2);
  });

  it("kharcha, refund aur supplier payment cash out hain", () => {
    const totals = ledgerTotals([
      row({ kind: "payment", inMinor: 90_000 }),
      row({ kind: "expense", inMinor: 0, outMinor: 30_000 }),
      row({ kind: "refund", inMinor: 0, outMinor: 10_000 }),
      row({ kind: "supplier_payment", inMinor: 0, outMinor: 25_000 }),
    ]);

    expect(totals.cashInMinor).toBe(90_000);
    expect(totals.cashOutMinor).toBe(65_000);
    expect(totals.netCashMinor).toBe(25_000);
  });

  it("khaali cash book safe hai", () => {
    expect(ledgerTotals([])).toEqual({ salesMinor: 0, cashInMinor: 0, cashOutMinor: 0, netCashMinor: 0, rows: 0 });
  });

  it("signed amount in − out", () => {
    expect(signedMinor({ inMinor: 500, outMinor: 200 })).toBe(300);
    expect(signedMinor({ inMinor: 0, outMinor: 200 })).toBe(-200);
  });

  it("din ke hisaab se group aur tarteeb", () => {
    const days = groupByDay([
      row({ entryDate: "2026-03-11", kind: "payment", inMinor: 20_000 }),
      row({ entryDate: "2026-03-10", kind: "payment", inMinor: 50_000 }),
      row({ entryDate: "2026-03-10", kind: "expense", inMinor: 0, outMinor: 10_000 }),
      row({ entryDate: "2026-03-10", kind: "sale", inMinor: 70_000, isCash: false }),
    ]);

    expect(days.map((day) => day.date)).toEqual(["2026-03-10", "2026-03-11"]);
    expect(days[0]).toEqual({
      date: "2026-03-10",
      salesMinor: 70_000,
      cashInMinor: 50_000,
      cashOutMinor: 10_000,
      netCashMinor: 40_000,
    });
  });

  it("rows ki tarteeb: din, phir qism, phir hawala", () => {
    const sorted = sortLedger([
      row({ entryDate: "2026-03-11", kind: "sale", reference: "#9" }),
      row({ entryDate: "2026-03-10", kind: "expense", reference: "gas" }),
      row({ entryDate: "2026-03-10", kind: "sale", reference: "#2" }),
    ]).map((entry) => `${entry.entryDate}:${entry.kind}`);

    expect(sorted).toEqual(["2026-03-10:sale", "2026-03-10:expense", "2026-03-11:sale"]);
  });

  it("kinds ke labels translation keys hain", () => {
    expect(LEDGER_KINDS).toHaveLength(5);
    expect(kindLabelKey("sale")).toBe("Sale");
    expect(kindLabelKey("supplier_payment")).toBe("Supplier payment");
    expect(kindLabelKey("kuch-aur")).toBe("Other");
  });

  it("database row se shape banti hai", () => {
    expect(
      parseLedgerRow({
        entry_date: "2026-03-10T00:00:00Z",
        kind: "payment",
        reference: "cash",
        party: "12",
        in_minor: "5000",
        out_minor: null,
        is_cash: true,
      }),
    ).toEqual({
      entryDate: "2026-03-10",
      kind: "payment",
      reference: "cash",
      party: "12",
      inMinor: 5000,
      outMinor: 0,
      isCash: true,
    });
  });

  it("CSV: rupees mein, khali jagah khali, header theek", () => {
    expect([...LEDGER_CSV_HEADER]).toEqual(["date", "kind", "reference", "party", "in", "out", "flow"]);

    const csv = ledgerCsvRows([
      row({ entryDate: "2026-03-10", kind: "payment", reference: "cash", party: "12", inMinor: 125_050 }),
      row({ entryDate: "2026-03-11", kind: "expense", reference: "gas", party: "PSO", inMinor: 0, outMinor: 50_000 }),
    ]);

    expect(csv[0]).toEqual(["2026-03-10", "payment", "cash", "12", "1250.50", "", "cash"]);
    expect(csv[1]).toEqual(["2026-03-11", "expense", "gas", "PSO", "", "500.00", "cash"]);
  });
});

describe("accounting — wiring", () => {
  const root = path.resolve(__dirname, "../..");

  it("migration: periods, guards aur ledger", () => {
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/0030_accounting.sql"), "utf8");

    expect(sql).toContain("create table if not exists public.accounting_periods");
    expect(sql).toContain("function public.period_locked");
    expect(sql).toContain("function public.period_lock");
    expect(sql).toContain("function public.period_unlock");
    expect(sql).toContain("function public.guard_locked_period");
    expect(sql).toContain("function public.ledger_rows");
    expect(sql).toContain("expenses_period_guard");
    expect(sql).toContain("orders_period_guard");
    expect(sql).toContain("on delete to public.accounting_periods do instead nothing");
  });

  it("combined migrations mein shamil hai", () => {
    const combine = fs.readFileSync(path.join(root, "scripts/combine-migrations.mjs"), "utf8");
    expect(combine).toContain("0030_accounting.sql");
  });

  it("nav, page, actions aur CSV route jure hue hain", () => {
    const nav = fs.readFileSync(path.join(root, "apps/web/lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/accounting"');

    const page = fs.readFileSync(path.join(root, "apps/web/app/(admin)/admin/accounting/page.tsx"), "utf8");
    expect(page).toContain("Mahina band karein aur cash book dekhein");
    expect(page).toContain("lockPeriodAction");
    expect(page).toContain("unlockPeriodAction");

    const actions = fs.readFileSync(path.join(root, "apps/web/app/(admin)/admin/accounting/actions.ts"), "utf8");
    expect(actions).toContain("period.closed");
    expect(actions).toContain("period.reopened");

    const route = fs.readFileSync(
      path.join(root, "apps/web/app/api/admin/accounting/ledger/route.ts"),
      "utf8",
    );
    expect(route).toContain("loadLedger");
    expect(route).toContain("text/csv");
  });
});

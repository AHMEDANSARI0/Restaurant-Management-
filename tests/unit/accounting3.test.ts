import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ui from "../../apps/web/messages/ui.json";
import {
  balanceOf,
  kindLabelKey,
  mapPettyError,
  parseBox,
  parseEntries,
  parseEntry,
  pettyTotals,
  validateSpend,
  validateTopup,
  type PettyEntry,
} from "../../apps/web/lib/accounting/petty-cash";
import {
  buildInvoiceNumber,
  DEFAULT_FISCAL,
  fiscalTotals,
  fiscalYearFor,
  fbrStatusLabelKey,
  fbrTone,
  parseConfig,
  parseInvoice,
  parseInvoices,
  validateFiscalConfig,
  type FiscalInvoice,
} from "../../apps/web/lib/accounting/fiscal";

const ROOT = path.resolve(__dirname, "../..");
const TODAY = "2026-08-15";

function entry(overrides: Partial<PettyEntry> = {}): PettyEntry {
  return {
    id: "e1",
    boxId: "b1",
    kind: "out",
    amountMinor: 12_000,
    category: "transport",
    reason: "rickshaw",
    expenseId: "x1",
    occurredOn: "2026-08-15",
    createdAt: "2026-08-15T10:00:00Z",
    ...overrides,
  };
}

function invoice(overrides: Partial<FiscalInvoice> = {}): FiscalInvoice {
  return {
    id: "i1",
    invoiceNumber: "INV-2026-000001",
    fiscalYear: 2026,
    serial: 1,
    issuedOn: "2026-08-15",
    issuedAt: "2026-08-15T10:00:00Z",
    totalMinor: 250_000,
    currency: "PKR",
    orderId: "o1",
    orderNumber: 12,
    tableLabel: "T-4",
    fbrStatus: "not_sent",
    fbrReference: null,
    ...overrides,
  };
}

describe("petty cash — box ka hisaab", () => {
  it("float + in − out", () => {
    const entries = [
      entry({ kind: "in", amountMinor: 200_000 }),
      entry({ id: "e2", kind: "out", amountMinor: 12_000 }),
    ];

    expect(balanceOf({ floatMinor: 500_000, entries })).toBe(688_000);
  });

  it("kharcha ki jaanch", () => {
    const base = { reason: "rickshaw", occurredOn: TODAY, today: TODAY };

    expect(validateSpend({ ...base, amountMinor: 12_000, balanceMinor: 500_000 })).toBeNull();
    expect(validateSpend({ ...base, amountMinor: 0, balanceMinor: 500_000 })).toBe("amount");
    expect(validateSpend({ ...base, reason: "ok", amountMinor: 100, balanceMinor: 500_000 })).toBe("reason");
    expect(validateSpend({ ...base, occurredOn: "2026-08-16", amountMinor: 100, balanceMinor: 500_000 })).toBe("future");
    expect(validateSpend({ ...base, amountMinor: 600_000, balanceMinor: 500_000 })).toBe("not_enough");
  });

  it("top-up ki jaanch", () => {
    expect(validateTopup({ amountMinor: 1000, reason: "counter se" })).toBeNull();
    expect(validateTopup({ amountMinor: 0, reason: "counter se" })).toBe("amount");
    expect(validateTopup({ amountMinor: 1000, reason: "ok" })).toBe("reason");
  });

  it("totals aur labels", () => {
    const totals = pettyTotals([
      entry({ kind: "in", amountMinor: 200_000 }),
      entry({ id: "e2", amountMinor: 12_000 }),
      entry({ id: "e3", amountMinor: 3_000 }),
    ]);

    expect(totals.inMinor).toBe(200_000);
    expect(totals.outMinor).toBe(15_000);
    expect(totals.entries).toBe(3);
    expect(kindLabelKey("in")).toBe("Cash in");
    expect(kindLabelKey("out")).toBe("Cash out");
  });

  it("parse aur error mapping", () => {
    expect(parseBox({ id: "b", float_minor: "500000", balance_minor: 488000 })).toMatchObject({
      floatMinor: 500_000,
      balanceMinor: 488_000,
      isActive: true,
    });
    expect(parseEntry({ id: "e", kind: "in", amount_minor: 5, occurred_on: "2026-08-15T00:00:00Z" })).toMatchObject({
      kind: "in",
      amountMinor: 5,
      occurredOn: "2026-08-15",
    });
    expect(parseEntries("x")).toEqual([]);
    expect(mapPettyError("not enough cash in the box (balance 100, asked 500)")).toBe("not_enough");
    expect(mapPettyError("a reason is required (3+ characters)")).toBe("reason");
    expect(mapPettyError("the accounting period for 2026-08-15 is closed")).toBe("period_locked");
  });
});

describe("fiscal — gapless numbering", () => {
  it("fiscal year July se June", () => {
    expect(fiscalYearFor("2026-08-15", 7)).toBe(2026);
    expect(fiscalYearFor("2026-03-15", 7)).toBe(2025);
    expect(fiscalYearFor("2026-06-30", 7)).toBe(2025);
    expect(fiscalYearFor("2026-07-01", 7)).toBe(2026);
  });

  it("invoice number banta hai", () => {
    expect(buildInvoiceNumber("inv", 2026, 1)).toBe("INV-2026-000001");
    expect(buildInvoiceNumber("inv", 2026, 42)).toBe("INV-2026-000042");
    expect(buildInvoiceNumber("  ", 2026, 7)).toBe("INV-2026-000007");
    expect(buildInvoiceNumber("my shop!", 2026, 1)).toBe("MYSHOP-2026-000001");
  });

  it("config ki jaanch", () => {
    expect(validateFiscalConfig(DEFAULT_FISCAL)).toBeNull();
    expect(validateFiscalConfig({ ...DEFAULT_FISCAL, prefix: "" })).toBe("prefix");
    expect(validateFiscalConfig({ ...DEFAULT_FISCAL, prefix: "TOOLONGPREFIX" })).toBe("prefix");
    expect(validateFiscalConfig({ ...DEFAULT_FISCAL, yearStartMonth: 13 })).toBe("month");
    expect(validateFiscalConfig({ ...DEFAULT_FISCAL, sellerNtn: "x".repeat(21) })).toBe("ntn");
  });

  it("config parse", () => {
    expect(parseConfig(null)).toEqual(DEFAULT_FISCAL);
    expect(
      parseConfig({ enabled: "true", prefix: "SALE", year_start_month: 1, seller_ntn: "123", seller_strn: "456" }),
    ).toEqual({ enabled: true, prefix: "SALE", yearStartMonth: 1, sellerNtn: "123", sellerStrn: "456" });
  });

  it("totals aur FBR labels", () => {
    const totals = fiscalTotals([
      invoice(),
      invoice({ id: "i2", serial: 2, invoiceNumber: "INV-2026-000002", fbrStatus: "submitted", totalMinor: 100_000 }),
      invoice({ id: "i3", serial: 3, invoiceNumber: "INV-2026-000003", fbrStatus: "failed" }),
    ]);

    expect(totals.count).toBe(3);
    expect(totals.totalMinor).toBe(600_000);
    expect(totals.submitted).toBe(1);
    expect(totals.pending).toBe(1);
    expect(totals.failed).toBe(1);
    expect(totals.lastNumber).toBe("INV-2026-000003");

    expect(fbrStatusLabelKey("submitted")).toBe("Sent to FBR");
    expect(fbrTone("submitted")).toBe("success");
    expect(fbrTone("failed")).toBe("destructive");
    expect(fbrTone("not_sent")).toBe("muted");
  });

  it("invoice parse", () => {
    expect(
      parseInvoice({ id: "i", invoice_number: "INV-2026-000001", serial: "1", total_minor: "250000", issued_on: "2026-08-15" }),
    ).toMatchObject({ invoiceNumber: "INV-2026-000001", serial: 1, totalMinor: 250_000, issuedOn: "2026-08-15" });
    expect(parseInvoices(null)).toEqual([]);
  });
});

describe("petty cash + fiscal — wiring", () => {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/0033_petty_cash_fiscal.sql"), "utf8");

  it("migration mein tables aur RPCs", () => {
    expect(sql).toContain("create table if not exists public.petty_cash_boxes");
    expect(sql).toContain("create table if not exists public.petty_cash_entries");
    expect(sql).toContain("create table if not exists public.fiscal_sequences");
    expect(sql).toContain("create table if not exists public.fiscal_invoices");
    expect(sql).toContain("function public.petty_cash_spend");
    expect(sql).toContain("function public.petty_cash_topup");
    expect(sql).toContain("function public.fiscal_issue_invoice");
    expect(sql).toContain("function public.fiscal_fbr_payload");
    expect(sql).toContain("on delete to public.petty_cash_entries do instead nothing");
    expect(sql).toContain("on delete to public.fiscal_invoices do instead nothing");
  });

  it("petty cash kharcha expenses bhi banata hai", () => {
    expect(sql).toContain("'petty_cash'");
    expect(sql).toContain("insert into public.expenses");
  });

  it("pages, nav aur audit labels", () => {
    const nav = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/petty-cash"');
    expect(nav).toContain('href: "/admin/fiscal-invoices"');

    const petty = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/petty-cash/page.tsx"), "utf8");
    expect(petty).toContain("spendPettyAction");

    const fiscal = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/fiscal-invoices/page.tsx"), "utf8");
    expect(fiscal).toContain("issueInvoiceAction");

    const audit = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
    expect(audit).toContain("petty.spent");
    expect(audit).toContain("fiscal.invoice_issued");
  });

  it("naye UI lafz dictionary mein (en + ur)", () => {
    for (const key of ["Petty cash", "Fiscal invoices", "Invoice issue karein", "Box mein cash", "Gapless invoice number + FBR stub"]) {
      expect(key in ui, `missing: ${key}`).toBe(true);
      expect((ui as Record<string, { ur: string }>)[key].ur.length).toBeGreaterThan(0);
    }
  });
});

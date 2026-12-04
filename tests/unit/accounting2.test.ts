import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ui from "../../apps/web/messages/ui.json";
import {
  creditTotals,
  mapCreditNoteError,
  nextNoteNumber,
  parseCreditNote,
  parseCreditNotes,
  statusLabelKey,
  validateCreditNote,
  type CreditNote,
} from "../../apps/web/lib/payables/credit-notes";
import {
  categoryLabelKey,
  dueRecurring,
  monthlyTotalMinor,
  nextRunOn,
  parseRecurring,
  parseRecurringList,
  paidViaLabelKey,
  RECURRING_CATEGORIES,
  validateRecurring,
  yearlyTotalMinor,
  type RecurringExpense,
} from "../../apps/web/lib/expenses/recurring";
import { remainingMinor, billStatus } from "../../apps/web/lib/payables/payables";

const ROOT = path.resolve(__dirname, "../..");
const TODAY = "2026-03-20";

function note(overrides: Partial<CreditNote> = {}): CreditNote {
  return {
    id: "n1",
    billId: "b1",
    billNumber: "INV-1",
    supplierId: "s1",
    supplierName: "Karachi Traders",
    noteNumber: "CN-2026-0001",
    noteDate: "2026-03-10",
    amountMinor: 30_000,
    reason: "kharab maal",
    status: "open",
    voidReason: null,
    createdAt: "2026-03-10T10:00:00Z",
    ...overrides,
  };
}

function recurring(overrides: Partial<RecurringExpense> = {}): RecurringExpense {
  return {
    id: "r1",
    name: "Dukan ka kiraya",
    category: "rent",
    amountMinor: 150_000,
    paidVia: "bank",
    vendor: "Landlord",
    note: null,
    dayOfMonth: 1,
    nextRunOn: "2026-04-01",
    lastPostedOn: "2026-03-01",
    isActive: true,
    due: false,
    ...overrides,
  };
}

describe("credit notes — jaanch", () => {
  it("theek note qabool", () => {
    expect(
      validateCreditNote({ amountMinor: 30_000, dueMinor: 100_000, noteNumber: "CN-1", noteDate: TODAY, today: TODAY }),
    ).toBeNull();
  });

  it("zero / negative raqam mana", () => {
    expect(
      validateCreditNote({ amountMinor: 0, dueMinor: 100_000, noteNumber: "CN-1", noteDate: TODAY, today: TODAY }),
    ).toBe("amount");
  });

  it("baqi se zyada note mana", () => {
    expect(
      validateCreditNote({ amountMinor: 120_000, dueMinor: 100_000, noteNumber: "CN-1", noteDate: TODAY, today: TODAY }),
    ).toBe("too_much");
  });

  it("future date mana, khaali number mana", () => {
    expect(
      validateCreditNote({ amountMinor: 100, dueMinor: 100_000, noteNumber: "CN-1", noteDate: "2026-03-21", today: TODAY }),
    ).toBe("future");
    expect(
      validateCreditNote({ amountMinor: 100, dueMinor: 100_000, noteNumber: "  ", noteDate: TODAY, today: TODAY }),
    ).toBe("number");
  });

  it("agli note ka number", () => {
    expect(nextNoteNumber([], 2026)).toBe("CN-2026-0001");
    expect(nextNoteNumber([note()], 2026)).toBe("CN-2026-0002");
    expect(nextNoteNumber([note({ noteNumber: "CN-2025-0009" })], 2026)).toBe("CN-2026-0001");
    expect(
      nextNoteNumber([note({ noteNumber: "CN-2026-0007" }), note({ id: "n2", noteNumber: "CN-2026-0003" })], 2026),
    ).toBe("CN-2026-0008");
  });

  it("totals: open aur void alag", () => {
    const totals = creditTotals([
      note({ amountMinor: 30_000 }),
      note({ id: "n2", status: "void", amountMinor: 10_000 }),
      note({ id: "n3", amountMinor: 5_000 }),
    ]);

    expect(totals.open).toBe(2);
    expect(totals.openMinor).toBe(35_000);
    expect(totals.voided).toBe(1);
    expect(totals.voidMinor).toBe(10_000);
  });

  it("status label aur error mapping", () => {
    expect(statusLabelKey("open")).toBe("Open");
    expect(statusLabelKey("void")).toBe("Void");
    expect(mapCreditNoteError("credit note of 5 exceeds the due amount 3")).toBe("too_much");
    expect(mapCreditNoteError("this credit note number is already used")).toBe("number_used");
    expect(mapCreditNoteError("cannot add a credit note to a voided bill")).toBe("bill_void");
    expect(mapCreditNoteError("kuch aur")).toBe("failed");
  });

  it("parse", () => {
    expect(parseCreditNote({ id: "x", amount_minor: "5000", status: "void", note_date: "2026-03-10T00:00:00Z" })).toMatchObject({
      amountMinor: 5000,
      status: "void",
      noteDate: "2026-03-10",
    });
    expect(parseCreditNotes(null)).toEqual([]);
  });

  it("bill ka baqi credit ke baad kam hota hai", () => {
    const bill = {
      id: "b1",
      supplierId: "s1",
      supplierName: "Traders",
      billNumber: "INV-1",
      billDate: "2026-03-01",
      dueDate: "2026-03-31",
      amountMinor: 100_000,
      paidMinor: 40_000,
      creditMinor: 30_000,
      status: "open",
    };

    expect(remainingMinor(bill)).toBe(30_000);
    expect(billStatus(bill)).toBe("partial");
    expect(billStatus({ ...bill, paidMinor: 70_000 })).toBe("paid");
  });
});

describe("recurring — agli tareekh aur jaanch", () => {
  it("usi mahine ki tareekh aage ho to wahi din", () => {
    expect(nextRunOn(25, TODAY)).toBe("2026-03-25");
    expect(nextRunOn(20, TODAY)).toBe("2026-03-20");
  });

  it("guzar gayi tareekh ho to agla mahina", () => {
    expect(nextRunOn(1, TODAY)).toBe("2026-04-01");
    expect(nextRunOn(15, "2026-03-16")).toBe("2026-04-15");
  });

  it("disambar ke baad january", () => {
    expect(nextRunOn(5, "2026-12-20")).toBe("2027-01-05");
  });

  it("din 1 se 28 tak hi rehta hai", () => {
    expect(nextRunOn(31, TODAY)).toBe("2026-03-28");
    expect(nextRunOn(0, TODAY)).toBe("2026-04-01");
  });

  it("form ki jaanch", () => {
    expect(validateRecurring({ name: "Kiraya", category: "rent", amountMinor: 100_000, paidVia: "bank", dayOfMonth: 1 })).toBeNull();
    expect(validateRecurring({ name: "", category: "rent", amountMinor: 1000, paidVia: "cash", dayOfMonth: 1 })).toBe("name");
    expect(validateRecurring({ name: "x", category: "rent", amountMinor: 0, paidVia: "cash", dayOfMonth: 1 })).toBe("amount");
    expect(validateRecurring({ name: "x", category: "rent", amountMinor: 10, paidVia: "cash", dayOfMonth: 29 })).toBe("day");
    expect(validateRecurring({ name: "x", category: "nope", amountMinor: 10, paidVia: "cash", dayOfMonth: 1 })).toBe("category");
    expect(validateRecurring({ name: "x", category: "rent", amountMinor: 10, paidVia: "cheque", dayOfMonth: 1 })).toBe("paid_via");
  });

  it("due list aur totals", () => {
    const rows = [
      recurring({ id: "a", nextRunOn: "2026-03-01", amountMinor: 150_000 }),
      recurring({ id: "b", nextRunOn: "2026-04-01", amountMinor: 50_000 }),
      recurring({ id: "c", nextRunOn: "2026-03-10", isActive: false, amountMinor: 999_000 }),
    ];

    expect(dueRecurring(rows, TODAY).map((row) => row.id)).toEqual(["a"]);
    expect(monthlyTotalMinor(rows)).toBe(200_000);
    expect(yearlyTotalMinor(rows)).toBe(2_400_000);
  });

  it("labels", () => {
    expect(RECURRING_CATEGORIES).toContain("rent");
    expect(categoryLabelKey("utilities")).toBe("Utilities");
    expect(categoryLabelKey("kuch")).toBe("Other");
    expect(paidViaLabelKey("bank")).toBe("Bank");
  });

  it("parse", () => {
    expect(parseRecurring({ id: "r", amount_minor: "150000", day_of_month: 5, next_run_on: "2026-04-05" })).toMatchObject({
      amountMinor: 150_000,
      dayOfMonth: 5,
      nextRunOn: "2026-04-05",
      isActive: true,
    });
    expect(parseRecurringList("x")).toEqual([]);
  });
});

describe("credit notes + recurring — wiring", () => {
  it("migration: tables, RPCs aur guards", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/0032_credit_notes_recurring.sql"), "utf8");

    expect(sql).toContain("create table if not exists public.supplier_credit_notes");
    expect(sql).toContain("create table if not exists public.recurring_expenses");
    expect(sql).toContain("function public.payable_credit_note_save");
    expect(sql).toContain("function public.payable_credit_note_void");
    expect(sql).toContain("function public.recurring_expense_run");
    expect(sql).toContain("function public.supplier_aging");
    expect(sql).toContain("expenses_recurring_once_idx");
    expect(sql).toContain("on delete to public.supplier_credit_notes do instead nothing");
    expect(sql).toContain("on delete to public.recurring_expenses do instead nothing");
  });

  it("due ka hisaab credit note se update hota hai", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/0032_credit_notes_recurring.sql"), "utf8");
    expect(sql).toContain("payable_paid_minor(o.id) - public.payable_credit_minor(o.id)");
  });

  it("pages, nav aur actions jure hue hain", () => {
    const nav = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/credit-notes"');
    expect(nav).toContain('href: "/admin/recurring-expenses"');

    const creditPage = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/credit-notes/page.tsx"), "utf8");
    expect(creditPage).toContain("saveCreditNoteAction");
    expect(creditPage).toContain("voidCreditNoteAction");

    const recurringPage = fs.readFileSync(
      path.join(ROOT, "apps/web/app/(admin)/admin/recurring-expenses/page.tsx"),
      "utf8",
    );
    expect(recurringPage).toContain("runRecurringAction");
    expect(recurringPage).toContain("toggleRecurringAction");

    const audit = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
    expect(audit).toContain("credit_note.created");
    expect(audit).toContain("recurring.posted");
  });

  it("naye UI lafz dictionary mein hain", () => {
    const keys = ["Credit notes", "Recurring kharche", "Ab post karein", "Naya credit note", "Mahine ka total"];

    for (const key of keys) {
      expect(key in ui, `missing: ${key}`).toBe(true);
      expect((ui as Record<string, { ur: string }>)[key].ur.length).toBeGreaterThan(0);
    }
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  AGING_BUCKETS,
  agingBucket,
  agingTotals,
  billStatus,
  bucketLabelKey,
  buyDateIssues,
  canPay,
  canVoid,
  daysBetween,
  daysLate,
  dueText,
  isOverdue,
  paidRatio,
  parseAmountMinor,
  remainingMinor,
  sortBills,
  statusLabelKey,
  supplierRows,
  type BillLike,
} from "../../apps/web/lib/payables/payables";

const TODAY = "2026-03-15";

function bill(overrides: Partial<BillLike> = {}): BillLike {
  return {
    id: "b1",
    supplierId: "s1",
    supplierName: "Karachi Traders",
    billNumber: "INV-1",
    billDate: "2026-02-01",
    dueDate: "2026-03-15",
    amountMinor: 100_000,
    paidMinor: 0,
    status: "open",
    ...overrides,
  };
}

describe("payables — tareekhein aur din", () => {
  it("do tareekhon ke din ginta hai (mahina, saal sab)", () => {
    expect(daysBetween("2026-03-15", "2026-03-15")).toBe(0);
    expect(daysBetween("2026-03-01", "2026-03-15")).toBe(14);
    expect(daysBetween("2026-02-01", "2026-03-01")).toBe(28);
    expect(daysBetween("2025-03-01", "2026-03-01")).toBe(365);
  });

  it("due date ke baad kitne din late", () => {
    expect(daysLate({ dueDate: "2026-03-15" }, TODAY)).toBe(0);
    expect(daysLate({ dueDate: "2026-03-10" }, TODAY)).toBe(5);
    expect(daysLate({ dueDate: "2026-03-20" }, TODAY)).toBe(-5);
  });
});

describe("payables — bill ka hisaab", () => {
  it("baqi = amount − paid, kabhi negative nahi", () => {
    expect(remainingMinor({ amountMinor: 5000, paidMinor: 0 })).toBe(5000);
    expect(remainingMinor({ amountMinor: 5000, paidMinor: 2000 })).toBe(3000);
    expect(remainingMinor({ amountMinor: 5000, paidMinor: 9000 })).toBe(0);
  });

  it("status khud amount se banta hai", () => {
    expect(billStatus({ status: "open", amountMinor: 100, paidMinor: 0 })).toBe("open");
    expect(billStatus({ status: "open", amountMinor: 100, paidMinor: 40 })).toBe("partial");
    expect(billStatus({ status: "open", amountMinor: 100, paidMinor: 100 })).toBe("paid");
    expect(billStatus({ status: "void", amountMinor: 100, paidMinor: 0 })).toBe("void");
  });

  it("overdue sirf khule aur late bills par", () => {
    expect(isOverdue(bill({ dueDate: "2026-03-10" }), TODAY)).toBe(true);
    expect(isOverdue(bill({ dueDate: "2026-03-20" }), TODAY)).toBe(false);
    expect(isOverdue(bill({ dueDate: "2026-03-10", paidMinor: 100_000 }), TODAY)).toBe(false);
    expect(isOverdue(bill({ dueDate: "2026-03-10", status: "void" }), TODAY)).toBe(false);
  });

  it("paid ratio 0 se 1 ke darmiyan", () => {
    expect(paidRatio({ amountMinor: 1000, paidMinor: 0 })).toBe(0);
    expect(paidRatio({ amountMinor: 1000, paidMinor: 250 })).toBe(0.25);
    expect(paidRatio({ amountMinor: 1000, paidMinor: 5000 })).toBe(1);
    expect(paidRatio({ amountMinor: 0, paidMinor: 0 })).toBe(0);
  });
});

describe("payables — aging buckets", () => {
  it("har umar apni bucket mein", () => {
    expect(agingBucket(bill({ dueDate: TODAY }), TODAY)).toBe("current");
    expect(agingBucket(bill({ dueDate: "2026-03-16" }), TODAY)).toBe("current");
    expect(agingBucket(bill({ dueDate: "2026-03-10" }), TODAY)).toBe("d1_30");
    expect(agingBucket(bill({ dueDate: "2026-02-15" }), TODAY)).toBe("d1_30");
    expect(agingBucket(bill({ dueDate: "2026-02-10" }), TODAY)).toBe("d31_60");
    expect(agingBucket(bill({ dueDate: "2026-01-01" }), TODAY)).toBe("d61_90");
    expect(agingBucket(bill({ dueDate: "2025-11-01" }), TODAY)).toBe("d90_plus");
  });

  it("30/60/90 ki hadd exact hai", () => {
    expect(agingBucket(bill({ dueDate: "2026-02-13" }), TODAY)).toBe("d1_30");
    expect(agingBucket(bill({ dueDate: "2026-02-12" }), TODAY)).toBe("d31_60");
    expect(agingBucket(bill({ dueDate: "2026-01-14" }), TODAY)).toBe("d31_60");
    expect(agingBucket(bill({ dueDate: "2026-01-13" }), TODAY)).toBe("d61_90");
    expect(agingBucket(bill({ dueDate: "2025-12-15" }), TODAY)).toBe("d61_90");
    expect(agingBucket(bill({ dueDate: "2025-12-14" }), TODAY)).toBe("d90_plus");
  });

  it("paid aur void bills kisi bucket mein nahi", () => {
    expect(agingBucket(bill({ dueDate: "2026-01-01", paidMinor: 100_000 }), TODAY)).toBeNull();
    expect(agingBucket(bill({ dueDate: "2026-01-01", status: "void" }), TODAY)).toBeNull();
  });

  it("totals buckets aur overdue ko jama karte hain", () => {
    const bills = [
      bill({ id: "a", dueDate: TODAY, amountMinor: 10_000 }),
      bill({ id: "b", dueDate: "2026-03-05", amountMinor: 20_000 }),
      bill({ id: "c", dueDate: "2026-02-01", amountMinor: 30_000, paidMinor: 5_000 }),
      bill({ id: "d", dueDate: "2025-12-01", amountMinor: 40_000, status: "void" }),
    ];

    const totals = agingTotals(bills, TODAY);
    expect(totals.currentMinor).toBe(10_000);
    expect(totals.d1_30Minor).toBe(20_000);
    expect(totals.d31_60Minor).toBe(25_000);
    expect(totals.d90PlusMinor).toBe(0);
    expect(totals.totalMinor).toBe(55_000);
    expect(totals.overdueMinor).toBe(45_000);
  });

  it("bucket labels translation keys hain", () => {
    expect(AGING_BUCKETS).toHaveLength(5);
    expect(bucketLabelKey("current")).toBe("Not due yet");
    expect(bucketLabelKey("d90_plus")).toBe("90+ days late");
  });
});

describe("payables — supplier wise", () => {
  it("supplier ke hisaab se due aur overdue jama", () => {
    const rows = supplierRows(
      [
        bill({ id: "a", supplierId: "s1", supplierName: "A", amountMinor: 10_000, dueDate: "2026-03-01" }),
        bill({ id: "b", supplierId: "s1", supplierName: "A", amountMinor: 5_000, dueDate: TODAY }),
        bill({ id: "c", supplierId: "s2", supplierName: "B", amountMinor: 50_000, dueDate: "2026-03-01" }),
      ],
      TODAY,
    );

    expect(rows).toHaveLength(2);
    expect(rows[0].supplierId).toBe("s2");
    expect(rows.find((row) => row.supplierId === "s1")).toMatchObject({
      bills: 2,
      dueMinor: 15_000,
      overdueMinor: 10_000,
      worstDaysLate: 14,
    });
  });

  it("paid bills row se nikal jate hain", () => {
    const rows = supplierRows([bill({ amountMinor: 1000, paidMinor: 1000 })], TODAY);
    expect(rows).toEqual([]);
  });
});

describe("payables — adaigi aur void ki ijazat", () => {
  it("theek adaigi qabool", () => {
    expect(canPay(bill(), 50_000)).toEqual({ ok: true });
  });

  it("zero, negative aur ziyada adaigi mana", () => {
    expect(canPay(bill(), 0)).toEqual({ ok: false, error: "amount" });
    expect(canPay(bill(), -5)).toEqual({ ok: false, error: "amount" });
    expect(canPay(bill(), 150_000)).toEqual({ ok: false, error: "overpay" });
  });

  it("void aur paid bill par adaigi mana", () => {
    expect(canPay(bill({ status: "void" }), 100)).toEqual({ ok: false, error: "void" });
    expect(canPay(bill({ paidMinor: 100_000 }), 100)).toEqual({ ok: false, error: "paid" });
  });

  it("void sirf tab jab koi paisa na diya gaya ho", () => {
    expect(canVoid({ status: "open", paidMinor: 0 })).toBe(true);
    expect(canVoid({ status: "open", paidMinor: 500 })).toBe(false);
    expect(canVoid({ status: "void", paidMinor: 0 })).toBe(false);
  });
});

describe("payables — form ki jaanch", () => {
  it("amount parse hota hai (comma aur decimal)", () => {
    expect(parseAmountMinor("12500")).toBe(1_250_000);
    expect(parseAmountMinor("12,500")).toBe(1_250_000);
    expect(parseAmountMinor("12500.50")).toBe(1_250_050);
    expect(parseAmountMinor("0")).toBeNull();
    expect(parseAmountMinor("-100")).toBeNull();
    expect(parseAmountMinor("abc")).toBeNull();
    expect(parseAmountMinor("1.234")).toBeNull();
  });

  it("tareekhein: due bill se pehle nahi, future nahi", () => {
    expect(buyDateIssues({ billDate: "2026-03-01", dueDate: "2026-03-15", todayISO: TODAY })).toBeNull();
    expect(buyDateIssues({ billDate: "2026-03-10", dueDate: "2026-03-01", todayISO: TODAY })).toBe("due_before_bill");
    expect(buyDateIssues({ billDate: "2026-04-01", dueDate: "2026-04-01", todayISO: TODAY })).toBe("future");
    expect(buyDateIssues({ billDate: "15-03-2026", dueDate: "2026-03-15", todayISO: TODAY })).toBe("bill_date");
  });

  it("due ka aam bol chaal wala text", () => {
    expect(dueText({ dueDate: TODAY }, TODAY)).toBe("Due today");
    expect(dueText({ dueDate: "2026-03-10" }, TODAY)).toBe("5 days late");
    expect(dueText({ dueDate: "2026-03-14" }, TODAY)).toBe("1 day late");
    expect(dueText({ dueDate: "2026-03-20" }, TODAY)).toBe("Due in 5 days");
  });

  it("tarteeb: overdue pehle, phir baqi khuLe, phir paid, phir void", () => {
    const order = sortBills(
      [
        bill({ id: "paid", billNumber: "P", paidMinor: 100_000 }),
        bill({ id: "void", billNumber: "V", status: "void" }),
        bill({ id: "later", billNumber: "L", dueDate: "2026-03-25" }),
        bill({ id: "late", billNumber: "A", dueDate: "2026-03-01" }),
      ],
      TODAY,
    ).map((row) => row.id);

    expect(order).toEqual(["late", "later", "paid", "void"]);
  });

  it("status labels translation keys hain", () => {
    expect(statusLabelKey("open")).toBe("Open");
    expect(statusLabelKey("partial")).toBe("Part paid");
    expect(statusLabelKey("paid")).toBe("Paid");
    expect(statusLabelKey("void")).toBe("Void");
  });
});

describe("payables — wiring", () => {
  const root = path.resolve(__dirname, "../..");

  it("migration bill, adaigi, aging aur RLS ke saath aati hai", () => {
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/0029_payables.sql"), "utf8");

    expect(sql).toContain("create table if not exists public.supplier_bills");
    expect(sql).toContain("create table if not exists public.supplier_bill_payments");
    expect(sql).toContain("function public.payable_save_bill");
    expect(sql).toContain("function public.payable_pay_bill");
    expect(sql).toContain("function public.payable_void_bill");
    expect(sql).toContain("function public.supplier_aging");
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("on delete to public.supplier_bills do instead nothing");
  });

  it("combined file mein migration shamil hai", () => {
    const combine = fs.readFileSync(path.join(root, "scripts/combine-migrations.mjs"), "utf8");
    expect(combine).toContain("0029_payables.sql");
  });

  it("nav, page aur actions jure hue hain", () => {
    const nav = fs.readFileSync(path.join(root, "apps/web/lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/payables"');

    const page = fs.readFileSync(path.join(root, "apps/web/app/(admin)/admin/payables/page.tsx"), "utf8");
    expect(page).toContain("Supplier ko kitna dena hai, kab tak");
    expect(page).toContain("saveBillAction");
    expect(page).toContain("payBillAction");
    expect(page).toContain("voidBillAction");

    const actions = fs.readFileSync(path.join(root, "apps/web/app/(admin)/admin/payables/actions.ts"), "utf8");
    expect(actions).toContain("payable.bill_created");
    expect(actions).toContain("payable.payment_recorded");
    expect(actions).toContain("payable.bill_voided");
    expect(actions).toContain("clientPaymentId");
  });

  it("audit labels dono zubanon mein mojood hain", () => {
    const dictionary = JSON.parse(fs.readFileSync(path.join(root, "apps/web/messages/ui.json"), "utf8"));

    for (const label of [
      "Supplier bill added",
      "Supplier payment recorded",
      "Supplier bill cancelled",
    ]) {
      expect(dictionary[label]).toBeTruthy();
      expect(dictionary[label].ur).toBeTruthy();
    }
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  SHARE_PARTS,
  allocationsTotal,
  buildAllocations,
  changeSelection,
  isItemSettled,
  isItemSplitSettled,
  payableItems,
  remainingAmount,
  remainingQuantity,
  selectAll,
  selectShare,
  selectionAmount,
  selectionSummary,
  selectionTotal,
  shareProgress,
  shareQuantities,
  shareQuantity,
  toggleItem,
  type PayableItem,
} from "../../apps/web/lib/payments/item-split";

/**
 * Phase 29 — item-wise split ("ye samosa us ka, chai meri").
 *
 * Sab se ahem: jo line ka paisa mil gaya wo dobara nahi bikta, aur lines ka
 * jorh payment ki raqam ke barabar hota hai — ek paisa bhi idhar udhar nahi.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function item(overrides: Partial<PayableItem>): PayableItem {
  return {
    id: "line-1",
    name: "Chicken Biryani",
    quantityMilli: 1000,
    totalMinor: 45000,
    paidQuantityMilli: 0,
    paidMinor: 0,
    ...overrides,
  };
}

describe("line ka baqi hissa", () => {
  it("paid quantity aur paisa nikal jata hai", () => {
    const line = item({ quantityMilli: 3000, totalMinor: 90000, paidQuantityMilli: 1000, paidMinor: 30000 });
    expect(remainingQuantity(line)).toBe(2000);
    expect(remainingAmount(line)).toBe(60000);
    expect(isItemSettled(line)).toBe(false);
  });

  it("poori line mil gayi to settled", () => {
    const line = item({ paidQuantityMilli: 1000, paidMinor: 45000 });
    expect(isItemSettled(line)).toBe(true);
    expect(remainingQuantity(line)).toBe(0);
    expect(remainingAmount(line)).toBe(0);
  });

  it("baqi list mein sirf baqi lines aati hain", () => {
    const lines = [item({ id: "a" }), item({ id: "b", paidQuantityMilli: 1000, paidMinor: 45000 })];
    expect(payableItems(lines).map((row) => row.id)).toEqual(["a"]);
  });

  it("sab lines settled ho to poora bill item-wise khatam", () => {
    const settled = [item({ id: "a", paidQuantityMilli: 1000, paidMinor: 45000 })];
    expect(isItemSplitSettled(settled)).toBe(true);
    expect(isItemSplitSettled([item({})])).toBe(false);
    expect(isItemSplitSettled([])).toBe(false);
  });
});

describe("selected hisse ki raqam", () => {
  it("poori quantity chunne par bilkul bacha hua paisa", () => {
    const line = item({ quantityMilli: 3000, totalMinor: 90001, paidQuantityMilli: 1000, paidMinor: 30000 });
    expect(selectionAmount(line, 2000)).toBe(60001);
  });

  it("aadhi quantity par unit rate ke hisaab se", () => {
    const line = item({ quantityMilli: 2000, totalMinor: 45000 });
    expect(selectionAmount(line, 1000)).toBe(22500);
  });

  it("baqi se zyada quantity nahi chuni ja sakti", () => {
    const line = item({ quantityMilli: 1000, totalMinor: 45000, paidQuantityMilli: 400, paidMinor: 18000 });
    expect(selectionAmount(line, 5000)).toBe(27000);
  });

  it("khali selection ka zero", () => {
    expect(selectionAmount(item({}), 0)).toBe(0);
    expect(selectionAmount(item({ paidQuantityMilli: 1000, paidMinor: 45000 }), 1000)).toBe(0);
  });
});

describe("selection aur allocations", () => {
  const lines = [
    item({ id: "a", name: "Biryani", totalMinor: 45000 }),
    item({ id: "b", name: "Chai", quantityMilli: 2000, totalMinor: 10000 }),
    item({ id: "c", name: "Raita", totalMinor: 5000, paidQuantityMilli: 1000, paidMinor: 5000 }),
  ];

  it("jumla sirf chuni hui lines ka", () => {
    expect(selectionTotal(lines, { a: 1000, b: 1000 })).toBe(45000 + 5000);
    expect(selectionSummary(lines, { a: 1000, b: 1000 })).toEqual({ lines: 2, quantityMilli: 2000 });
  });

  it("settled line selection mein aa jaye to bhi paisa nahi", () => {
    expect(selectionTotal(lines, { c: 1000 })).toBe(0);
    expect(buildAllocations(lines, { c: 1000 })).toEqual([]);
  });

  it("allocations mein quantity aur raqam dono", () => {
    const allocations = buildAllocations(lines, { a: 1000, b: 1000 });
    expect(allocations).toEqual([
      { orderItemId: "a", quantityMilli: 1000, amountMinor: 45000 },
      { orderItemId: "b", quantityMilli: 1000, amountMinor: 5000 },
    ]);
    expect(allocationsTotal(allocations)).toBe(50000);
  });

  it("ek tap se poori bachi quantity chunti hai, dobara tap se hatti hai", () => {
    const line = item({ id: "x", quantityMilli: 2000, totalMinor: 10000 });
    const on = toggleItem({}, line);
    expect(on).toEqual({ x: 2000 });
    expect(toggleItem(on, line)).toEqual({});
  });

  it("+/− se aadha hissa bhi chuna ja sakta hai, zero par nikal jata hai", () => {
    const line = item({ id: "x", quantityMilli: 2000, totalMinor: 10000 });
    let selection = changeSelection({}, line, 1000);
    expect(selection).toEqual({ x: 1000 });
    selection = changeSelection(selection, line, 5000);
    expect(selection).toEqual({ x: 2000 });
    selection = changeSelection(selection, line, -2000);
    expect(selection).toEqual({});
  });

  it("selectAll baqi sab kuch chun leta hai", () => {
    expect(selectAll(lines)).toEqual({ a: 1000, b: 2000 });
  });
});

describe("server ki shartein", () => {
  it("migration 0020 mein table, view aur RPC hain", () => {
    const sql = read("supabase/migrations/0020_item_payments.sql");
    expect(sql).toContain("create table public.order_payment_items");
    expect(sql).toContain("create or replace view public.order_item_paid");
    expect(sql).toContain("create or replace function public.record_payment_items");
    expect(sql).toContain("enable row level security");
    // hisaab ka check server par bhi
    expect(sql).toContain("ke barabar nahi");
  });

  it("RPC line ki quantity aur order dono check karta hai", () => {
    const sql = read("supabase/migrations/0020_item_payments.sql");
    expect(sql).toContain("is not part of this order");
    expect(sql).toContain("quantity baqi nahi");
  });

  it("payments API allocations ka jorh check karta hai", () => {
    const route = read("apps/web/app/api/pos/payments/route.ts");
    expect(route).toContain("allocation_mismatch");
    expect(route).toContain("record_payment_items");
    expect(route).toContain("allocationsTotal");
  });

  it("items API sirf apne tenant ka order deta hai", () => {
    const route = read("apps/web/app/api/pos/orders/[orderId]/items/route.ts");
    expect(route).toContain("PIN_SESSION_COOKIE");
    expect(route).toContain('eq("tenant_id", session.tenantId)');
    expect(route).toContain("order_item_paid");
  });

  it("payment sheet item-wise mode bhejta hai", () => {
    const sheet = read("apps/web/components/pos/payment-sheet.tsx");
    expect(sheet).toContain("buildAllocations");
    expect(sheet).toContain("allocations:");
    expect(sheet).toContain("toggleItem");
  });
});

describe("Phase 33 — ek line do-tin logon mein", () => {
  it("hisson ka jorh hamesha poori quantity", () => {
    for (const quantity of [1000, 1001, 2000, 3000, 700, 2500]) {
      for (const parts of [2, 3, 4]) {
        const shares = shareQuantities(quantity, parts);
        expect(shares.length, `${quantity}/${parts}`).toBe(parts);
        expect(shares.reduce((sum, value) => sum + value, 0), `${quantity}/${parts}`).toBe(quantity);
        expect(new Set(shares).size <= 2).toBe(true);
      }
    }
  });

  it("aadhi plate = 500 milli, teen log = 334/333/333", () => {
    expect(shareQuantities(1000, 2)).toEqual([500, 500]);
    expect(shareQuantities(1000, 3)).toEqual([334, 333, 333]);
    expect(shareQuantities(1000, 1)).toEqual([1000]);
    expect(shareQuantities(0, 3)).toEqual([0, 0, 0]);
  });

  it("pehla hissa sab se bada (bacha hua milli pehle)", () => {
    expect(shareQuantities(10, 4)).toEqual([3, 3, 2, 2]);
  });

  it("baqi quantity se zyada nahi — paid hissa nikal jata hai", () => {
    const line = item({ quantityMilli: 1000, totalMinor: 45000, paidQuantityMilli: 500, paidMinor: 22500 });
    const shares = shareQuantities(remainingQuantity(line), 2);
    expect(shares).toEqual([250, 250]);
    expect(shareQuantity(line, 2, 0)).toBe(250);
    expect(shareQuantity(line, 2, 5)).toBe(250); // index clamp
  });

  it("progress se pata chalta hai kitne hisse bant chuke", () => {
    const line = item({ quantityMilli: 1000, totalMinor: 45000, paidQuantityMilli: 500, paidMinor: 22500 });
    expect(shareProgress(line, 2)).toEqual({ parts: 2, taken: 1, left: 1 });
    // 3 hisse: 334 + 333 + 333 — 500 mila yani pehla hissa poora, doosra aadha
    expect(shareProgress(line, 3)).toEqual({ parts: 3, taken: 1, left: 2 });
  });

  it("share chunne par selection us hisse ki quantity banti hai", () => {
    const line = item({ id: "x", quantityMilli: 2000, totalMinor: 90000 });
    expect(selectShare({}, line, 2)).toEqual({ x: 1000 });
    expect(selectShare({}, line, 4)).toEqual({ x: 500 });
    // baqi selections chhooti nahi jatin
    expect(selectShare({ y: 1000 }, line, 2)).toEqual({ y: 1000, x: 1000 });
  });

  it("aakhri hissa bilkul bacha hua paisa deta hai", () => {
    const line = item({ quantityMilli: 1000, totalMinor: 1001 });
    const all = shareQuantities(1000, 3);
    // pehle do hisse unit rate se, aakhri (poori bachi quantity) bacha hua paisa
    const first = selectionAmount(line, all[0]);
    const remainingAfter = item({
      quantityMilli: 1000 - all[0],
      totalMinor: 1001 - first,
    });
    const second = selectionAmount(remainingAfter, all[1]);
    const remainingLast = item({
      quantityMilli: 1000 - all[0] - all[1],
      totalMinor: 1001 - first - second,
    });
    const last = selectionAmount(remainingLast, all[2]);

    expect(first + second + last).toBe(1001);
  });

  it("payment sheet par share chips hain aur tr() se label", () => {
    const sheet = read("apps/web/components/pos/payment-sheet.tsx");
    expect(sheet).toContain("SHARE_PARTS");
    expect(sheet).toContain("selectShare");
    expect(sheet).toContain("shareProgress");
    expect(sheet).toContain('tr("Share")');
  });
});

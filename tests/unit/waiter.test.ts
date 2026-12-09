import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  addItem,
  availableItems,
  buildOrderBody,
  cartSummary,
  changeQuantity,
  filterMenu,
  itemLabel,
  sortTables,
  splitTables,
  tableTone,
  type WaiterLine,
  type WaiterTable,
} from "../../apps/web/lib/pos/waiter";
import type { PosMenuCategory, PosMenuItem } from "../../apps/web/lib/pos/menu";

/**
 * Phase 27 — waiter ka mobile view.
 *
 * Waiter ek haath se chalta hai: mez chuno, item tap karo, kitchen bhejo.
 * Yahan wahi hisaab test hota hai — tarteeb, cart, filter, order ka body.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function table(overrides: Partial<WaiterTable>): WaiterTable {
  return {
    id: "t",
    label: "T1",
    code: "T1",
    seats: 4,
    busy: false,
    dueMinor: 0,
    waiterName: null,
    mine: false,
    ...overrides,
  };
}

function item(overrides: Partial<PosMenuItem>): PosMenuItem {
  return {
    id: "item-1",
    name: "Chicken Karahi",
    nameUr: "چکن کڑاہی",
    sku: "KAR-1",
    priceMinor: 120000,
    isWeighed: false,
    isAvailable: true,
    taxRateId: null,
    taxName: null,
    taxRateBps: null,
    taxInclusive: true,
    ...overrides,
  };
}

describe("table ka rang aur tarteeb", () => {
  it("bill baqi ho to rang 'due', warna chalu/khali", () => {
    expect(tableTone({ busy: false, dueMinor: 0 })).toBe("free");
    expect(tableTone({ busy: true, dueMinor: 0 })).toBe("running");
    expect(tableTone({ busy: true, dueMinor: 4500 })).toBe("due");
    // bill baqi hai magar table busy flag nahi — phir bhi 'due'
    expect(tableTone({ busy: false, dueMinor: 100 })).toBe("due");
  });

  it("apni table pehle, phir bill wali, phir chalu, phir khali", () => {
    const sorted = sortTables([
      table({ id: "1", code: "T1" }),
      table({ id: "2", code: "T2", busy: true }),
      table({ id: "3", code: "T3", dueMinor: 900 }),
      table({ id: "4", code: "T4", mine: true }),
    ]);

    expect(sorted.map((entry) => entry.code)).toEqual(["T4", "T3", "T2", "T1"]);
  });

  it("ek hi halat mein code number se lagta hai (T10, T2 ke baad)", () => {
    const sorted = sortTables([table({ code: "T10" }), table({ code: "T2" }), table({ code: "T1" })]);
    expect(sorted.map((entry) => entry.code)).toEqual(["T1", "T2", "T10"]);
  });

  it("meri tables aur baqi alag", () => {
    const groups = splitTables([
      table({ id: "a", mine: true }),
      table({ id: "b" }),
      table({ id: "c", mine: true }),
    ]);

    expect(groups.mine.map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(groups.others.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("khali board crash nahi karta", () => {
    expect(sortTables([])).toEqual([]);
    expect(splitTables([])).toEqual({ mine: [], others: [] });
  });
});

describe("cart", () => {
  const tea = item({ id: "tea", name: "Chai", priceMinor: 5000 });
  const kilo = item({ id: "kilo", name: "Seekh Kabab", priceMinor: 200000, isWeighed: true });

  it("ek hi item dobara tap karne se quantity barhti hai", () => {
    let lines = addItem([], tea, "l1");
    lines = addItem(lines, tea, "l2");

    expect(lines).toHaveLength(1);
    expect(lines[0].quantityMilli).toBe(2000);
  });

  it("wazan wali cheez alag line banti hai (250g aur 500g juda)", () => {
    let lines = addItem([], kilo, "l1");
    lines = addItem(lines, kilo, "l2");

    expect(lines).toHaveLength(2);
    expect(cartSummary(lines).subtotalMinor).toBe(400000);
  });

  it("quantity ghatane par line nikal jati hai, wazan 250g par ruk jata hai", () => {
    let lines = addItem([], tea, "l1");
    lines = changeQuantity(lines, "l1", -1000);
    expect(lines).toHaveLength(0);

    let weighed = addItem([], kilo, "l2");
    weighed = changeQuantity(weighed, "l2", -5000);
    expect(weighed[0].quantityMilli).toBe(250);
  });

  it("subtotal menu ke hisaab se aur item count theek", () => {
    let lines = addItem([], tea, "l1");
    lines = addItem(lines, tea, "l2");
    lines = addItem(lines, kilo, "l3");

    const summary = cartSummary(lines);
    expect(summary.lineCount).toBe(2);
    expect(summary.itemCount).toBe(3);
    expect(summary.subtotalMinor).toBe(210000);
  });

  it("khali cart ka subtotal zero", () => {
    expect(cartSummary([])).toEqual({ lineCount: 0, itemCount: 0, subtotalMinor: 0 });
  });
});

describe("menu filter", () => {
  const category = (overrides: Partial<PosMenuCategory>): PosMenuCategory => ({
    id: "c1",
    name: "Main",
    nameUr: "مین",
    items: [],
    ...overrides,
  });

  const menu = {
    categories: [
      category({
        id: "c1",
        name: "Karahi",
        items: [
          item({ id: "i1", name: "Chicken Karahi" }),
          item({ id: "i2", name: "Mutton Karahi", sku: "MUT-2" }),
        ],
      }),
      category({
        id: "c2",
        name: "Drinks",
        nameUr: "مشروبات",
        items: [item({ id: "i3", name: "Chai", nameUr: "چائے", sku: "TEA" })],
      }),
    ],
  };

  it("talash naam (English/Urdu) aur SKU par chalti hai", () => {
    expect(filterMenu(menu, { query: "mutton" })[0].items.map((i) => i.id)).toEqual(["i2"]);
    expect(filterMenu(menu, { query: "چائے" })[0].items.map((i) => i.id)).toEqual(["i3"]);
    expect(filterMenu(menu, { query: "mut-" })[0].items.map((i) => i.id)).toEqual(["i2"]);
  });

  it("khali category chhup jati hai, khali talash sab dikhati hai", () => {
    expect(filterMenu(menu, { query: "zzz" })).toEqual([]);
    expect(filterMenu(menu, {})).toHaveLength(2);
  });

  it("category chunne se sirf wohi rehti hai", () => {
    const result = filterMenu(menu, { categoryId: "c2" });
    expect(result.map((entry) => entry.id)).toEqual(["c2"]);
  });

  it("item ka naam chal rahi zubaan mein", () => {
    expect(itemLabel({ name: "Chai", nameUr: "چائے" }, "ur")).toBe("چائے");
    expect(itemLabel({ name: "Chai", nameUr: "چائے" }, "en")).toBe("Chai");
    expect(itemLabel({ name: "Chai", nameUr: null }, "ur")).toBe("Chai");
  });

  it("khatam item cart mein nahi jata", () => {
    const out = availableItems(category({ items: [item({ isAvailable: false }), item({ id: "ok" })] }));
    expect(out.map((entry) => entry.id)).toEqual(["ok"]);
  });
});

describe("order ka body", () => {
  const line: WaiterLine = {
    lineId: "l1",
    itemId: "11111111-1111-4111-8111-111111111111",
    name: "Chai",
    nameUr: null,
    priceMinor: 5000,
    quantityMilli: 2000,
    isWeighed: false,
    course: 1,
    modifiers: [],
  };

  it("wahi shape jo /api/pos/orders maangta hai", () => {
    const body = buildOrderBody({
      tenantId: "tenant-1",
      tableId: "22222222-2222-4222-8222-222222222222",
      clientOrderId: "33333333-3333-4333-8333-333333333333",
      lines: [line],
    }) as Record<string, unknown>;

    expect(body.orderType).toBe("dine_in");
    expect(body.tableId).toBe("22222222-2222-4222-8222-222222222222");
    expect(body.idempotencyKey).toBe("tenant-1:33333333-3333-4333-8333-333333333333");
    expect(body.lines).toEqual([
      { lineId: "l1", itemId: line.itemId, quantityMilli: 2000, modifiers: [], course: 1 },
    ]);
  });

  it("khali cart ka order nahi banta", () => {
    expect(
      buildOrderBody({ tenantId: "t", tableId: "b", clientOrderId: "c", lines: [] }),
    ).toBeNull();
  });
});

describe("page aur UI", () => {
  const page = read("app/(pos)/waiter/page.tsx");
  const board = read("components/pos/waiter-board.tsx");

  it("waiter ka apna page hai aur session ke baghair andar nahi jata", () => {
    expect(page).toContain("WaiterBoard");
    expect(page).toContain("PIN_SESSION_COOKIE");
    expect(page).toContain("/pin?error=session-required");
  });

  it("owner wale screens ka koi rasta nahi (dashboard wagaira)", () => {
    for (const forbidden of ["/admin", "/dashboard", "/reports", "/settings", "/platform"]) {
      expect(page, forbidden).not.toContain(`href="${forbidden}`);
      expect(board, forbidden).not.toContain(`href="${forbidden}`);
    }
  });

  it("mobile par touch target ≥44px hai", () => {
    // item row 52px, send button 48px, close 44px, table tile 92px
    expect(board).toContain("min-h-[52px]");
    expect(board).toContain("h-12");
    expect(board).toContain("size-11");
    expect(board).toContain("min-h-[92px]");
    expect(board).toContain("env(safe-area-inset-bottom)");
  });

  it("sab text tr() se guzarta hai (hardcoded Roman Urdu nahi)", () => {
    expect(board).toContain("useTr");
    expect(board).toMatch(/tr\("Send to kitchen"\)/);
    expect(board).toMatch(/tr\("My tables"\)/);
  });

  it("item tap par order server ko jata hai, pricing server karta hai", () => {
    expect(board).toContain("/api/pos/orders");
    expect(board).not.toContain("taxMinor");
    expect(board).not.toContain("serviceChargeMinor");
  });
});

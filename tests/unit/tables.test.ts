import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildTableBoard,
  isOrderHoldingTable,
  isValidTableCode,
  nextTableCode,
  normalizeTableCode,
  tableLabel,
  tableQrUrl,
  type DiningTable,
  type TableOrder,
} from "../../apps/web/lib/tables/board";
import { combinedMigrations } from "./combined";

/**
 * Phase 22 — dine-in tables aur har table ka QR.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");

const table = (overrides: Partial<DiningTable> = {}): DiningTable => ({
  id: "t1",
  code: "T1",
  name: null,
  seats: 4,
  zone: "Ground",
  sortOrder: 1,
  isActive: true,
  qrToken: "abcdef1234567890",
  ...overrides,
});

const order = (overrides: Partial<TableOrder> = {}): TableOrder => ({
  tableId: "t1",
  orderId: "o1",
  orderNumber: 12,
  status: "sent_to_kitchen",
  totalMinor: 100_000,
  dueMinor: 100_000,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...overrides,
});

describe("table code", () => {
  it("staff jo likhta hai usay saaf karte hain", () => {
    expect(normalizeTableCode(" t 3 ")).toBe("T3");
    expect(normalizeTableCode("terrace 1")).toBe("TERRACE-1");
    expect(normalizeTableCode("t_2")).toBe("T2");
    expect(normalizeTableCode("***")).toBe("");
  });

  it("code ki hadd 12 harf hai", () => {
    expect(normalizeTableCode("terrace-outdoor-2")).toBe("TERRACE-OUTD");
    expect(normalizeTableCode("terrace-outdoor-2").length).toBe(12);
  });

  it("sirf theek code qubool hota hai", () => {
    expect(isValidTableCode("T1")).toBe(true);
    expect(isValidTableCode("TERRACE-2")).toBe(true);
    expect(isValidTableCode("-T1")).toBe(false);
    expect(isValidTableCode("t1")).toBe(false);
    expect(isValidTableCode("")).toBe(false);
  });

  it("agla code khud tajweez karta hai", () => {
    expect(nextTableCode([])).toBe("T1");
    expect(nextTableCode(["T1", "T2"])).toBe("T3");
    expect(nextTableCode(["T1", "T3"])).toBe("T2");
  });
});

describe("table ka naam", () => {
  it("naam ho to naam, warna code", () => {
    expect(tableLabel({ code: "T3", name: "Window side" })).toBe("Window side");
    expect(tableLabel({ code: "T3", name: null })).toBe("T3");
    expect(tableLabel({ code: "T3", name: "   " })).toBe("T3");
  });

  it("QR link table ka token le kar chalta hai", () => {
    const url = tableQrUrl("https://demo.example.com/", "pub-token-1", "toka en");
    expect(url).toBe("https://demo.example.com/m/pub-token-1?table=toka%20en");
  });
});

describe("table khali ya qabza shuda", () => {
  it("paisa baqi ho to table qabza shuda", () => {
    expect(isOrderHoldingTable({ status: "sent_to_kitchen", dueMinor: 500 })).toBe(true);
    expect(isOrderHoldingTable({ status: "served", dueMinor: 1 })).toBe(true);
  });

  it("paisa mil gaya ya order band ho gaya to table khali", () => {
    expect(isOrderHoldingTable({ status: "served", dueMinor: 0 })).toBe(false);
    expect(isOrderHoldingTable({ status: "completed", dueMinor: 500 })).toBe(false);
    expect(isOrderHoldingTable({ status: "voided", dueMinor: 0 })).toBe(false);
  });

  it("board har table ka bill aur baqi jorh deta hai", () => {
    const board = buildTableBoard(
      [table(), table({ id: "t2", code: "T2", sortOrder: 2 })],
      [
        order(),
        order({ orderId: "o2", orderNumber: 13, totalMinor: 50_000, dueMinor: 20_000 }),
        order({ tableId: "t2", orderId: "o3", totalMinor: 30_000, dueMinor: 0 }),
      ],
      { now: Date.parse("2026-12-01T10:30:00.000Z") },
    );

    const first = board.tables.find((card) => card.id === "t1")!;
    expect(first.busy).toBe(true);
    expect(first.openOrders).toBe(2);
    expect(first.openTotalMinor).toBe(150_000);
    expect(first.dueMinor).toBe(120_000);
    expect(first.busyMinutes).toBe(30);

    // o3 ka paisa mil gaya — T2 khali
    const second = board.tables.find((card) => card.id === "t2")!;
    expect(second.busy).toBe(false);

    expect(board.summary).toEqual({
      total: 2,
      busy: 1,
      free: 1,
      openTotalMinor: 150_000,
      dueMinor: 120_000,
    });
  });

  it("qabza shuda tables pehle dikhti hain", () => {
    const board = buildTableBoard(
      [table(), table({ id: "t2", code: "T2", sortOrder: 2 })],
      [order({ tableId: "t2" })],
    );
    expect(board.tables[0].id).toBe("t2");
    expect(board.tables[0].busy).toBe(true);
  });

  it("band tables board se nikal jati hain (magar 'sab' mein rehti hain)", () => {
    const tables = [table(), table({ id: "t2", code: "T2", isActive: false })];
    expect(buildTableBoard(tables, []).tables.map((card) => card.id)).toEqual(["t1"]);
    expect(
      buildTableBoard(tables, [], { includeInactive: true }).tables.map((card) => card.id).sort(),
    ).toEqual(["t1", "t2"]);
  });

  it("doosri table ka order kisi aur table par nahi chadhta", () => {
    const board = buildTableBoard([table()], [order({ tableId: "zzz" })]);
    expect(board.tables[0].busy).toBe(false);
    expect(board.summary.busy).toBe(0);
  });
});

describe("kahan kahan juda hai", () => {
  const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

  it("POS page tables load karta hai aur terminal ko deta hai", () => {
    expect(read("app/(pos)/pos/page.tsx")).toContain("loadTableBoard(");
    expect(read("app/(pos)/pos/page.tsx")).toContain("tables={tables}");
  });

  it("POS order table ke saath jata hai", () => {
    const terminal = read("components/pos/pos-terminal.tsx");
    expect(terminal).toContain("tableId");
    expect(terminal).toContain('tr("Pick a table first")');
    expect(terminal).toContain("aria-pressed={orderType === value}");
  });

  it("POS API table check karta hai aur order par lagata hai", () => {
    const route = read("app/api/pos/orders/route.ts");
    expect(route).toContain("findActiveTable(");
    expect(route).toContain("unknown_table");
    expect(route).toContain(".update({ table_id: tableId");
    expect(route).toContain('const orderType = tableId ? "dine_in" : input.orderType;');
  });

  it("QR se aaya order bhi table par bandhta hai", () => {
    const route = read("app/api/public/orders/route.ts");
    expect(route).toContain("placePublicOrder(");
    expect(read("lib/public/place-order.ts")).toContain("loadTableByQrToken(");
    expect(route).toContain("tableToken");
    expect(read("lib/public/place-order.ts")).toContain("update({ table_id: tableId,");
    expect(read("app/(public)/m/[token]/page.tsx")).toContain("table={table}");
  });

  it("admin page scope se chalti hai aur nav mein hai", () => {
    const page = read("app/(admin)/admin/tables/page.tsx");
    expect(page).toContain('PageIntro icon="table"');
    expect(page).toContain("resolveAdminScope()");
    expect(page).toContain("loadTableBoard(scope.tenantId, scope.branchId");
    const nav = read("lib/nav/admin-nav.ts");
    expect(nav).toContain('href: "/admin/tables"');
  });

  it("har table ka alag QR — sheet aur rotate", () => {
    const sheet = read("app/(admin)/admin/tables/qr/page.tsx");
    expect(sheet).toContain("tableQrUrl(");
    expect(sheet).toContain("QRCode.toDataURL");
    expect(read("app/(admin)/admin/tables/actions.ts")).toContain("rotateTableToken(");
  });

  it("actions audit likhte hain (kaun ne kya badla)", () => {
    const actions = read("app/(admin)/admin/tables/actions.ts");
    for (const action of ["table.created", "table.updated", "table.archived", "table.restored", "table.qr_rotated"]) {
      expect(actions, action).toContain(`"${action}"`);
    }
  });
});

describe("migration 0018", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/0018_tables.sql"),
    "utf8",
  );

  it("dining_tables table aur orders.table_id banti hai", () => {
    expect(sql).toContain("create table if not exists public.dining_tables");
    expect(sql).toContain("alter table public.orders add column if not exists table_id uuid");
    expect(sql).toContain("references public.dining_tables (tenant_id, id) on delete restrict");
  });

  it("QR token poore system mein unique hai", () => {
    expect(sql).toContain("create unique index if not exists dining_tables_qr_token_key");
  });

  it("RLS chalu hai — sirf apne tenant ki tables", () => {
    expect(sql).toContain("alter table public.dining_tables enable row level security");
    expect(sql).toContain("using (tenant_id = public.auth_tenant_id())");
    expect(sql).toContain("public.auth_role() in ('owner', 'manager')");
  });

  it("table delete nahi hoti — FK restrict", () => {
    expect(sql).not.toMatch(/on delete cascade\s+-- table/i);
    expect((sql.match(/on delete restrict/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("all-migrations mein 0018 shamil hai", () => {
    // `npm run sql:all` se banta hai (git mein nahi) — helper us ke baghair bhi chalta hai
    const combined = combinedMigrations();
    expect(combined).toContain("0018_tables.sql");
    expect(combined).toContain("create table if not exists public.dining_tables");
  });
});

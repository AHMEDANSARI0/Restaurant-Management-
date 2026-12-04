import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  assignableStaff,
  buildTableBoard,
  shiftKind,
  shiftTargets,
  waiterText,
  type DiningTable,
} from "../../apps/web/lib/tables/board";
import { combinedMigrations } from "./combined";

/**
 * Phase 23 — table service: waiter assignment, move / merge.
 *
 * Asli Hisaab DB function mein hai (move_table_orders / assign_table_waiter) — usay
 * asli Postgres par chala kar check kiya gaya hai. Yahan wo hissa hai jo app ke
 * andar faisla karta hai: kaunsi tables target ban sakti hain, merge kab kehlata hai.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

const table = (overrides: Partial<DiningTable> = {}): DiningTable => ({
  id: "t1",
  code: "T1",
  name: null,
  seats: 4,
  zone: "Ground",
  sortOrder: 1,
  isActive: true,
  qrToken: "abcdef1234567890",
  waiterId: null,
  waiterName: null,
  ...overrides,
});

describe("move ya merge", () => {
  it("target khali ho to move, warna merge", () => {
    expect(shiftKind(false)).toBe("move");
    expect(shiftKind(true)).toBe("merge");
  });

  it("target list mein khud table nahi aati, band tables bhi nahi", () => {
    const tables = [
      table(),
      table({ id: "t2", code: "T2", sortOrder: 2 }),
      table({ id: "t3", code: "T3", isActive: false }),
    ];
    expect(shiftTargets(tables, "t1").map((row) => row.id)).toEqual(["t2"]);
  });

  it("target par kaam wali tafseel (busy) bani rehti hai", () => {
    const board = buildTableBoard(
      [table(), table({ id: "t2", code: "T2", sortOrder: 2 })],
      [
        {
          tableId: "t2",
          orderId: "o1",
          orderNumber: 5,
          status: "served",
          totalMinor: 5000,
          dueMinor: 5000,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    );
    const targets = shiftTargets(board.tables, "t1");
    expect(targets[0].busy).toBe(true);
    expect(shiftKind(targets[0].busy)).toBe("merge");
  });
});

describe("waiter", () => {
  it("sirf service wala active staff assign ho sakta hai", () => {
    const staff = assignableStaff([
      { id: "p1", fullName: "Sana", role: "waiter", isActive: true },
      { id: "p2", fullName: "Ali", role: "cashier", isActive: true },
      { id: "p3", fullName: "Bilal", role: "waiter", isActive: false },
      { id: "p4", fullName: "Kitchen", role: "kitchen", isActive: true },
      { id: "p5", fullName: "Ahmed", role: "owner", isActive: true },
    ]);
    expect(staff.map((person) => person.fullName)).toEqual(["Ahmed", "Ali", "Sana"]);
  });

  it("table ka waiter naam dikhta hai, warna kuch nahi", () => {
    expect(waiterText({ waiterName: "Sana" })).toBe("Sana");
    expect(waiterText({ waiterName: "  " })).toBe(null);
    expect(waiterText({ waiterName: null })).toBe(null);
  });

  it("board waiter ki tafseel chhorta nahi", () => {
    const board = buildTableBoard([table({ waiterId: "p1", waiterName: "Sana" })], []);
    expect(board.tables[0].waiterId).toBe("p1");
    expect(board.tables[0].waiterName).toBe("Sana");
  });
});

describe("kahan kahan juda hai", () => {
  it("actions waiter aur move dono likhte hain (audit ke saath)", () => {
    const actions = read("app/(admin)/admin/tables/actions.ts");
    expect(actions).toContain("assignWaiterAction");
    expect(actions).toContain("moveTableOrdersAction");
    for (const code of ["table.waiter_assigned", "table.waiter_cleared", "table.moved", "table.merged"]) {
      expect(actions, code).toContain(`"${code}"`);
    }
  });

  it("move DB function se hota hai (aadha adhoora nahi)", () => {
    const service = read("lib/tables/service.ts");
    expect(service).toContain('rpc("move_table_orders"');
    expect(service).toContain('rpc("assign_table_waiter"');
    expect(service).toContain("nothing-to-move");
    expect(service).toContain("targetBusy ? \"merge\" : \"move\"");
  });

  it("admin page par waiter chunna aur move karna mojood hai", () => {
    const page = read("app/(admin)/admin/tables/page.tsx");
    expect(page).toContain("listServiceStaff(scope.tenantId)");
    expect(page).toContain("assignWaiterAction");
    expect(page).toContain("moveTableOrdersAction");
    expect(page).toContain('tr("Move / merge to")');
  });

  it("POS par apni tables pehle aati hain", () => {
    const posPage = read("app/(pos)/pos/page.tsx");
    expect(posPage).toContain("mine: Boolean(card.waiterId && card.waiterId === session.profileId)");
    expect(posPage).toContain("Number(b.mine) - Number(a.mine)");
    expect(read("components/pos/pos-terminal.tsx")).toContain('tr("mine")');
  });
});

describe("migration 0019", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/0019_tables_service.sql"),
    "utf8",
  );

  it("waiter_id usi tenant ke profile se bandhta hai", () => {
    expect(sql).toContain("add column if not exists waiter_id uuid");
    expect(sql).toContain("foreign key (tenant_id, waiter_id)");
    expect(sql).toContain("references public.profiles (tenant_id, id) on delete set null");
  });

  it("move ek hi transaction mein — sirf chalu order", () => {
    expect(sql).toContain("create or replace function public.move_table_orders");
    expect(sql).toContain("and status in ('open', 'sent_to_kitchen', 'ready', 'served')");
    expect(sql).toContain("if p_from = p_to then");
    expect(sql).toContain("and is_active;");
  });

  it("assign function sirf same tenant ka staff qubool karta hai", () => {
    expect(sql).toContain("create or replace function public.assign_table_waiter");
    expect(sql).toContain("and tenant_id = p_tenant");
    expect(sql).toContain("role in ('waiter', 'cashier', 'manager', 'owner')");
    expect(sql).toContain("security definer");
  });

  it("0018 ke baghair saaf error deta hai", () => {
    expect(sql).toContain("0018_tables.sql pehle chalayein");
  });

  it("all-migrations mein shamil hai", () => {
    const combined = combinedMigrations();
    expect(combined).toContain("0019_tables_service.sql");
    expect(combined).toContain("public.move_table_orders");
  });
});

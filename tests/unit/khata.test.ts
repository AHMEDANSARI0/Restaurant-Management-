import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0046_khata.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/khata.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const LIB = fs.readFileSync(path.join(ROOT, "apps/web/lib/crm/khata.ts"), "utf8");
const PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/khata/page.tsx"), "utf8");
const DETAIL = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/khata/[customerId]/page.tsx"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/khata/actions.ts"), "utf8");
const NAV = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const rpcReplies: Record<string, unknown> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const reply = rpcReplies[name];
      if (reply === "error") return { data: null, error: { message: "boom" } };
      if (reply === "limit") return { data: null, error: { message: "limit se zyada udhaar" } };
      if (reply === "blocked") return { data: null, error: { message: "is customer ka khata band hai" } };
      if (reply === "no_limit") return { data: null, error: { message: "pehle limit rakhein" } };
      return { data: reply ?? null, error: null };
    },
  }),
}));

let khata: typeof import("../../apps/web/lib/crm/khata");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  khata = await import("../../apps/web/lib/crm/khata");
});

const TENANT = "11111111-1111-1111-1111-111111111111";
const CUSTOMER = "22222222-2222-2222-2222-222222222222";

describe("0046 — khata (customer udhaar)", () => {
  it("combine list mein 0046 shamil hai", () => {
    expect(COMBINE).toContain("0046_khata.sql");
  });

  it("accounts + entries tables, tenant scoped", () => {
    expect(SQL).toContain("create table if not exists public.khata_accounts");
    expect(SQL).toContain("create table if not exists public.khata_entries");
    expect(SQL).toContain("unique (tenant_id, customer_id)");
    expect(SQL).toContain("references public.customers (tenant_id, id)");
  });

  it("entries immutable (update/delete block)", () => {
    expect(SQL).toContain("create or replace function public.block_khata_change()");
    expect(SQL).toContain("create trigger khata_entries_immutable");
  });

  it("teen error codes: K0001 limit, K0002 blocked, K0003 no limit", () => {
    expect(SQL).toContain("errcode = 'K0001'");
    expect(SQL).toContain("errcode = 'K0002'");
    expect(SQL).toContain("errcode = 'K0003'");
  });

  it("aging FIFO har customer ke andar (partition by customer_id)", () => {
    expect(SQL).toContain("partition by e.customer_id order by e.due_at nulls last, e.created_at, e.id");
  });

  it("advance jama allowed (balance minus)", () => {
    expect(SQL).toContain("'is_advance', (v_balance - v_amount) < 0");
  });

  it("purana register import: due_at diya ja sakta hai", () => {
    expect(SQL).toContain("v_due_at timestamptz");
    expect(SQL).toContain("coalesce(v_due_at, now() + (v_due_days || ' days')::interval)");
  });

  it("SQL suite limit, block, advance, writeoff, aging, cross-tenant cover karti hai", () => {
    expect(SUITE).toContain("limit se zyada udhaar qabool ho gaya");
    expect(SUITE).toContain("block ho kar bhi udhaar chala gaya");
    expect(SUITE).toContain("advance minus nahi hua");
    expect(SUITE).toContain("dusre tenant ko khata nazar aa gaya");
  });
});

describe("khata helpers", () => {
  it("tone: clear / ok / near / over", () => {
    expect(khata.khataTone(0, 100000)).toBe("clear");
    expect(khata.khataTone(-5000, 100000)).toBe("clear");
    expect(khata.khataTone(20000, 100000)).toBe("ok");
    expect(khata.khataTone(85000, 100000)).toBe("near");
    expect(khata.khataTone(100000, 100000)).toBe("over");
    expect(khata.khataTone(5000, 0)).toBe("over");
  });

  it("limit % 0–100 ke andar", () => {
    expect(khata.limitUsedPct(50000, 100000)).toBe(50);
    expect(khata.limitUsedPct(200000, 100000)).toBe(100);
    expect(khata.limitUsedPct(-5000, 100000)).toBe(0);
    expect(khata.limitUsedPct(5000, 0)).toBe(100);
  });

  it("overdue tone", () => {
    expect(khata.overdueTone(3)).toBe("fresh");
    expect(khata.overdueTone(20)).toBe("watch");
    expect(khata.overdueTone(45)).toBe("old");
  });

  it("payment methods fixed", () => {
    expect(khata.PAY_METHODS).toEqual(["cash", "jazzcash", "easypaisa", "bank", "card"]);
  });

  it("lib mein UI ka Roman Urdu nahi", () => {
    expect(LIB).not.toMatch(/"(kis se|kitna|wasooli|khata band|din purana)"/);
  });
});

describe("khata data layer", () => {
  it("list camelCase", async () => {
    rpcReplies.khata_list = [
      {
        customer_id: CUSTOMER,
        name: "Chacha Ji",
        phone: "03001234567",
        balance_minor: 150000,
        credit_limit_minor: 200000,
        available_minor: 50000,
        is_blocked: false,
        due_days: 15,
        overdue_days: 12,
        last_activity_at: "2026-11-20T10:00:00Z",
      },
    ];

    const rows = await khata.loadKhataList(TENANT);
    expect(rows[0].balanceMinor).toBe(150000);
    expect(rows[0].overdueDays).toBe(12);
    expect(rows[0].name).toBe("Chacha Ji");
  });

  it("list error par khaali", async () => {
    rpcReplies.khata_list = "error";
    expect(await khata.loadKhataList(TENANT)).toEqual([]);
  });

  it("aging defaults", async () => {
    rpcReplies.khata_aging = "error";
    const aging = await khata.loadKhataAging(TENANT);
    expect(aging.total_minor).toBe(0);
    expect(aging.customers_with_udhaar).toBe(0);
  });

  it("state error par safe default", async () => {
    rpcReplies.khata_state = "error";
    const state = await khata.loadKhataState(TENANT, CUSTOMER);
    expect(state.balanceMinor).toBe(0);
    expect(state.hasAccount).toBe(false);
    expect(state.customerId).toBe(CUSTOMER);
  });

  it("charge limit error mapping", async () => {
    rpcReplies.khata_charge = "limit";
    expect((await khata.chargeKhata({ tenantId: TENANT, customerId: CUSTOMER, amountMinor: 5000 })).error).toBe(
      "over_limit",
    );

    rpcReplies.khata_charge = "blocked";
    expect((await khata.chargeKhata({ tenantId: TENANT, customerId: CUSTOMER, amountMinor: 5000 })).error).toBe(
      "blocked",
    );

    rpcReplies.khata_charge = "no_limit";
    expect((await khata.chargeKhata({ tenantId: TENANT, customerId: CUSTOMER, amountMinor: 5000 })).error).toBe(
      "no_limit",
    );
  });

  it("charge success balance wapas", async () => {
    rpcReplies.khata_charge = { entry_id: "e1", balance_minor: 150000 };
    const result = await khata.chargeKhata({
      tenantId: TENANT,
      customerId: CUSTOMER,
      amountMinor: 150000,
      note: "Biryani",
    });
    expect(result).toEqual({ ok: true, balanceMinor: 150000 });
  });

  it("pay success advance flag", async () => {
    rpcReplies.khata_pay = { balance_minor: -20000, is_advance: true };
    const result = await khata.payKhata({
      tenantId: TENANT,
      customerId: CUSTOMER,
      amountMinor: 120000,
      method: "jazzcash",
    });
    expect(result.ok).toBe(true);
    expect(result.isAdvance).toBe(true);
    expect(result.balanceMinor).toBe(-20000);
  });

  it("limit set RPC args", async () => {
    rpcCalls.length = 0;
    rpcReplies.khata_set_limit = { credit_limit_minor: 200000 };
    await khata.setKhataLimit({ tenantId: TENANT, customerId: CUSTOMER, creditLimitMinor: 200000, dueDays: 30 });
    expect(rpcCalls.at(-1)).toMatchObject({
      name: "khata_set_limit",
      args: { p: { credit_limit_minor: 200000, due_days: 30, is_blocked: false } },
    });
  });

  it("writeoff wajah ke baghair error", async () => {
    rpcReplies.khata_writeoff = "error";
    const result = await khata.writeoffKhata({ tenantId: TENANT, customerId: CUSTOMER, amountMinor: 5000, note: "x" });
    expect(result.ok).toBe(false);
  });

  it("statement mapping + running balance", async () => {
    rpcReplies.khata_statement = [
      {
        id: "e2",
        kind: "payment",
        amount_minor: 50000,
        method: "cash",
        reference: null,
        note: null,
        due_at: null,
        order_id: null,
        created_at: "2026-12-01T10:00:00Z",
        running_minor: 100000,
      },
    ];
    const entries = await khata.loadStatement(TENANT, CUSTOMER);
    expect(entries[0].kind).toBe("payment");
    expect(entries[0].runningMinor).toBe(100000);
  });
});

describe("UI wiring — 48.1", () => {
  it("khata page: aging + list + limit bar", () => {
    expect(PAGE).toContain("loadKhataAging");
    expect(PAGE).toContain("loadKhataList");
    expect(PAGE).toContain("limitUsedPct");
  });

  it("customer register par chaar kaam", () => {
    expect(DETAIL).toContain("payAction");
    expect(DETAIL).toContain("chargeAction");
    expect(DETAIL).toContain("setLimitAction");
    expect(DETAIL).toContain("writeoffAction");
  });

  it("actions audit likhte hain", () => {
    for (const action of ["khata.limit_set", "khata.charge", "khata.payment", "khata.writeoff"]) {
      expect(ACTIONS, action).toContain(`action: "${action}"`);
      expect(AUDIT, action).toContain(`"${action}"`);
    }
  });

  it("nav mein Khata (notebook)", () => {
    expect(NAV).toContain('label: "Khata"');
    expect(NAV).toContain('icon: "notebook"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Khata", "Total udhaar", "Register", "Wasooli likhein", "Maaf karein"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

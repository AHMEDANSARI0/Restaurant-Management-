import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0041_plans_limits.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/plans_limits.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const NAV = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
const BILLING_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/billing/page.tsx"), "utf8");
const BILLING_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/billing/actions.ts"), "utf8");
const PLATFORM_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/page.tsx"), "utf8");
const TENANT_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/tenants/[id]/page.tsx"), "utf8");
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcCalls: { name: string; args: unknown }[] = [];
const rpcReplies: Record<string, unknown> = {};
const inserts: { table: string; row: unknown }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return { data: rpcReplies[name] ?? null, error: null };
    },
    from: (table: string) => ({
      insert: async (row: unknown) => {
        inserts.push({ table, row });
        return { error: null };
      },
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        order: () => ({ limit: async () => ({ data: [], error: null }) }),
      }),
    }),
  }),
}));

let plan: typeof import("../../apps/web/lib/billing/plan");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  plan = await import("../../apps/web/lib/billing/plan");
});

describe("0041 — plans, limits, enforcement", () => {
  it("combine list mein 0041 shamil hai", () => {
    expect(COMBINE).toContain("0041_plans_limits.sql");
  });

  it("plans mein asli limit columns", () => {
    for (const column of [
      "max_branches",
      "max_staff",
      "max_tables",
      "max_menu_items",
      "max_orders_per_month",
      "trial_days",
      "grace_days",
    ]) {
      expect(SQL).toContain(column);
    }
  });

  it("teen plan codes seed hote hain", () => {
    expect(SQL).toContain("set code = 'trial'");
    expect(SQL).toContain("set code = 'basic'");
    expect(SQL).toContain("set code = 'pro'");
  });

  it("enforcement trigger limit cross hone par P0010 deta hai", () => {
    expect(SQL).toContain("create or replace function public.plan_limit_guard()");
    expect(SQL).toContain("errcode = 'P0010'");
    expect(SQL).toContain("create trigger plan_limit_branches");
    expect(SQL).toContain("create trigger plan_limit_orders");
  });

  it("read-only guard naya order rok deta hai (P0011)", () => {
    expect(SQL).toContain("create or replace function public.read_only_guard()");
    expect(SQL).toContain("errcode = 'P0011'");
    expect(SQL).toContain("create trigger read_only_orders");
  });

  it("jis tenant ki subscription nahi, us par koi rok nahi", () => {
    expect(SQL).toContain("'no_subscription'");
  });

  it("trial expire + grace ke baad read-only", () => {
    expect(SQL).toContain("v_sub.trial_ends_at + make_interval(days =>");
    expect(SQL).toContain("'trial_expired'");
    expect(SQL).toContain("'past_due'");
  });

  it("demo tenants Pro par rehte hain (demo mein limit na aaye)", () => {
    expect(SQL).toContain("where t.id = s.tenant_id and t.is_demo");
  });

  it("support_tickets + RLS", () => {
    expect(SQL).toContain("create table if not exists public.support_tickets");
    expect(SQL).toContain("create policy support_tickets_tenant");
  });

  it("SQL suite limit + read-only dono check karti hai", () => {
    expect(SUITE).toContain("plan limit ke bawajood doosri branch ban gayi");
    expect(SUITE).toContain("read-only hone ke bawajood order ban gayi");
  });
});

describe("plan helpers", () => {
  it("price label minor units se banta hai", () => {
    expect(plan.priceLabel(499900)).toBe("Rs 4,999");
    expect(plan.priceLabel(0)).toBe("Rs 0");
  });

  it("usage percent limit ke baghair null", () => {
    expect(plan.usagePercent(2, null)).toBeNull();
    expect(plan.usagePercent(2, 4)).toBe(50);
    expect(plan.usagePercent(9, 4)).toBe(100);
  });

  it("usage tone: 80% par warning, 100% par full", () => {
    expect(plan.usageTone(1, 10)).toBe("normal");
    expect(plan.usageTone(8, 10)).toBe("warning");
    expect(plan.usageTone(10, 10)).toBe("full");
    expect(plan.usageTone(3, null)).toBe("none");
  });

  it("days label trial ke din dikhata hai, cancelled par khamosh", () => {
    expect(plan.daysLabel(9, "trial")).toBe("9 din baqi");
    expect(plan.daysLabel(0, "trial")).toBe("0 din");
    expect(plan.daysLabel(9, "cancelled")).toBe("");
    expect(plan.daysLabel(null, "active")).toBe("");
  });

  it("limit label insaani naam deta hai", () => {
    expect(plan.limitLabel("branches")).toBe("Branches");
    expect(plan.limitLabel("orders_per_month")).toBe("Orders / month");
  });
});

describe("loadTenantPlan", () => {
  it("RPC ka jawab camelCase mein aata hai (limits + usage sameth)", async () => {
    rpcReplies.tenant_plan = {
      has_subscription: true,
      status: "trial",
      plan_code: "pro",
      plan_name: "Pro",
      price_minor: 999900,
      currency: "PKR",
      days_left: 12,
      read_only: false,
      reason: null,
      limits: { branches: 20, staff: 200, tables: 300, menu_items: 3000, orders_per_month: 60000 },
    };
    rpcReplies.plan_usage = { branches: 2, staff: 7, tables: 12, menu_items: 40, orders_per_month: 55 };

    const result = await plan.loadTenantPlan("11111111-1111-1111-1111-111111111111");

    expect(result.planCode).toBe("pro");
    expect(result.daysLeft).toBe(12);
    expect(result.limits.branches).toBe(20);
    expect(result.usage.menu_items).toBe(40);
    expect(result.readOnly).toBe(false);
  });

  it("jawab na aaye to safe default (crash nahi)", async () => {
    rpcReplies.tenant_plan = null;
    rpcReplies.plan_usage = null;

    const result = await plan.loadTenantPlan("11111111-1111-1111-1111-111111111111");
    expect(result.hasSubscription).toBe(false);
    expect(result.status).toBe("none");
    expect(result.limits.branches).toBeNull();
    expect(result.usage.branches).toBe(0);
  });

  it("read-only state aage jati hai", async () => {
    rpcReplies.tenant_plan = {
      has_subscription: true,
      status: "past_due",
      read_only: true,
      reason: "past_due",
      limits: {},
    };
    const result = await plan.loadTenantPlan("11111111-1111-1111-1111-111111111111");
    expect(result.readOnly).toBe(true);
    expect(result.reason).toBe("past_due");
  });
});

describe("assignPlan", () => {
  it("plan_assign RPC ko sahi args bhejta hai", async () => {
    rpcCalls.length = 0;
    rpcReplies.plan_assign = { status: "active", plan_name: "Pro" };

    const result = await plan.assignPlan({
      tenantId: "11111111-1111-1111-1111-111111111111",
      planCode: "pro",
      status: "active",
      note: "upgrade",
    });

    expect(result.ok).toBe(true);
    expect(result.planName).toBe("Pro");
    expect(rpcCalls[0]).toMatchObject({
      name: "plan_assign",
      args: { p: { plan_code: "pro", status: "active", note: "upgrade" } },
    });
  });
});

describe("UI wiring", () => {
  it("admin nav mein 'Mera plan' mojood hai", () => {
    expect(NAV).toMatch(/label: "Mera plan"[\s\S]{0,80}icon: "credit-card"/);
  });

  it("billing page read-only warning + usage bars dikhata hai", () => {
    expect(BILLING_PAGE).toContain("plan.readOnly");
    expect(BILLING_PAGE).toContain("usagePercent");
    expect(BILLING_PAGE).toContain("requestUpgradeAction");
  });

  it("upgrade darkhwast support ticket banti hai", () => {
    expect(BILLING_ACTIONS).toContain('from("support_tickets")');
    expect(BILLING_ACTIONS).toContain('action: "billing.upgrade_requested"');
  });

  it("platform page MRR + plan dikhata hai", () => {
    expect(PLATFORM_PAGE).toContain("mrrMinor");
    expect(PLATFORM_PAGE).toContain("setTenantStatusAction");
  });

  it("tenant detail par plan lagane ka form hai", () => {
    expect(TENANT_PAGE).toContain("setPlanAction");
    expect(TENANT_PAGE).toContain('name="planCode"');
    expect(TENANT_PAGE).toContain('name="status"');
  });

  it("audit labels mojood hain", () => {
    expect(AUDIT).toContain('"billing.upgrade_requested"');
    expect(AUDIT).toContain('"platform.plan_changed"');
    expect(AUDIT).toContain('"platform.ticket_status"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Mera plan", "Kitna use hua", "Upgrade chahiye?", "Read-only", "MRR", "Plans"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

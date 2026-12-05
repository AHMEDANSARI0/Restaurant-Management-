import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0044_tenant_onboarding.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/tenant_onboarding.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const HEALTH_LIB = fs.readFileSync(path.join(ROOT, "apps/web/lib/platform/health.ts"), "utf8");
const ONBOARD_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/onboarding/page.tsx"), "utf8");
const ONBOARD_ACTIONS = fs.readFileSync(
  path.join(ROOT, "apps/web/app/(admin)/admin/onboarding/actions.ts"),
  "utf8",
);
const HEALTH_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/health/page.tsx"), "utf8");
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
      return { data: reply ?? null, error: null };
    },
  }),
}));

let health: typeof import("../../apps/web/lib/platform/health");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  health = await import("../../apps/web/lib/platform/health");
});

const TENANT = "11111111-1111-1111-1111-111111111111";

describe("0044 — onboarding + platform health", () => {
  it("combine list mein 0044 shamil hai", () => {
    expect(COMBINE).toContain("0044_tenant_onboarding.sql");
  });

  it("checklist asli data se banti hai (koi progress table nahi)", () => {
    expect(SQL).toContain("create or replace function public.tenant_onboarding(p jsonb)");
    expect(SQL).toContain("from public.menu_items where tenant_id = v_tenant");
    expect(SQL).toContain("from public.profiles");
    expect(SQL).toContain("from public.orders where tenant_id = v_tenant");
    expect(SQL).not.toContain("create table if not exists public.onboarding");
  });

  it("6 qadam: branch, menu, tables, staff, first_order, reports", () => {
    for (const key of ["branch", "menu", "tables", "staff", "first_order", "reports"]) {
      expect(SQL, key).toContain(`'key', '${key}'`);
    }
  });

  it("score 100 ka hisaab + next_step", () => {
    expect(SQL).toContain("v_score := (v_score * 100) / jsonb_array_length(v_steps);");
    expect(SQL).toContain("'next_step'");
  });

  it("health risk high/medium/new/ok", () => {
    expect(SQL).toContain("then 'high'");
    expect(SQL).toContain("then 'medium'");
    expect(SQL).toContain("then 'new'");
    expect(SQL).toContain("else 'ok'");
  });

  it("demo tenant health list se bahar", () => {
    expect(SQL).toContain("where t.is_demo = false");
  });

  it("SQL suite score, dismiss, only_risk cover karti hai", () => {
    expect(SUITE).toContain("shuru ka score 16 nahi");
    expect(SUITE).toContain("dismiss kaam nahi kiya");
    expect(SUITE).toContain("only_risk mein 7 din se kam silent tenant aa gaya");
    expect(SUITE).toContain("demo tenant health list mein aa gaya");
  });
});

describe("health helpers", () => {
  it("silence kinds", () => {
    expect(health.silenceOf(null)).toEqual({ kind: "never" });
    expect(health.silenceOf(0)).toEqual({ kind: "today" });
    expect(health.silenceOf(1)).toEqual({ kind: "yesterday" });
    expect(health.silenceOf(9)).toEqual({ kind: "days", days: 9 });
  });

  it("risk tone", () => {
    expect(health.riskTone("high")).toBe("danger");
    expect(health.riskTone("medium")).toBe("warning");
    expect(health.riskTone("new")).toBe("muted");
    expect(health.riskTone("ok")).toBe("ok");
  });

  it("har step ka label + href maujood hai", () => {
    for (const key of ["branch", "menu", "tables", "staff", "first_order", "reports"]) {
      expect(health.STEP_LABELS[key]).toBeTruthy();
      expect(health.STEP_LABELS[key].href.startsWith("/")).toBe(true);
    }
  });

  it("lib mein koi hardcoded Roman Urdu lafz nahi", () => {
    expect(HEALTH_LIB).not.toMatch(/"kabhi order nahi"|"din se chup"|"aaj order kiya"/);
  });
});

describe("health data layer", () => {
  it("onboarding default safe jab RPC fail ho", async () => {
    rpcReplies.tenant_onboarding = "error";
    const state = await health.loadOnboarding(TENANT);
    expect(state.score).toBe(0);
    expect(state.steps).toEqual([]);
    expect(state.tenantId).toBe(TENANT);
  });

  it("onboarding mapping", async () => {
    rpcReplies.tenant_onboarding = {
      tenant_id: TENANT,
      score: 66,
      steps: [
        { key: "branch", done: true },
        { key: "menu", done: true },
        { key: "first_order", done: false },
      ],
      next_step: "first_order",
      menu_items: 12,
      tables: 5,
      staff: 3,
      orders: 0,
      dismissed: false,
      done_at: null,
    };

    const state = await health.loadOnboarding(TENANT);
    expect(state.score).toBe(66);
    expect(state.nextStep).toBe("first_order");
    expect(state.steps.filter((step) => step.done).length).toBe(2);
    expect(state.menuItems).toBe(12);
  });

  it("dismiss RPC fail par ok:false", async () => {
    rpcReplies.onboarding_dismiss = "error";
    expect(await health.dismissOnboarding(TENANT)).toEqual({ ok: false });
  });

  it("dismiss RPC pass par ok:true", async () => {
    rpcReplies.onboarding_dismiss = { dismissed: true };
    expect(await health.dismissOnboarding(TENANT)).toEqual({ ok: true });
  });

  it("health rows camelCase + null days", async () => {
    rpcReplies.platform_health = [
      {
        tenant_id: TENANT,
        name: "Demo Kitchen",
        slug: "demo-kitchen",
        status: "active",
        sub_status: "active",
        german_extra: "ignore me",
        last_order_at: "2026-11-20T10:00:00Z",
        days_silent: 11,
        orders_30d: 84,
        onboard_score: 100,
        trial_ends_at: null,
        risk: "medium",
      },
      {
        tenant_id: "22222222-2222-2222-2222-222222222222",
        name: "Naya",
        slug: "naya",
        status: "trial",
        sub_status: "trial",
        last_order_at: null,
        days_silent: null,
        orders_30d: 0,
        onboard_score: 16,
        trial_ends_at: "2026-12-10T00:00:00Z",
        risk: "new",
      },
    ];

    const rows = await health.loadHealth(true);
    expect(rpcCalls.at(-1)).toMatchObject({ name: "platform_health", args: { p: { only_risk: true } } });
    expect(rows[0].daysSilent).toBe(11);
    expect(rows[0].risk).toBe("medium");
    expect(rows[1].daysSilent).toBeNull();
    expect(rows[1].risk).toBe("new");
  });

  it("health RPC fail par khaali list", async () => {
    rpcReplies.platform_health = "error";
    expect(await health.loadHealth()).toEqual([]);
  });
});

describe("UI wiring — 47.4", () => {
  it("onboarding page progress + dismiss", () => {
    expect(ONBOARD_PAGE).toContain("loadOnboarding");
    expect(ONBOARD_PAGE).toContain("dismissOnboardingAction");
    expect(ONBOARD_PAGE).toContain("STEP_LABELS");
    expect(ONBOARD_ACTIONS).toContain('action: "onboarding.dismissed"');
  });

  it("platform health page risk + silence dikhata hai", () => {
    expect(HEALTH_PAGE).toContain("loadHealth");
    expect(HEALTH_PAGE).toContain("riskTone");
    expect(HEALTH_PAGE).toContain("silenceOf");
  });

  it("nav mein Shuruat (rocket)", () => {
    expect(NAV).toContain('label: "Shuruat"');
    expect(NAV).toContain('icon: "rocket"');
    expect(AUDIT).toContain('"onboarding.dismissed"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Shuruat", "Aapki tayari", "Agla qadam", "Health", "Khatre mein"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

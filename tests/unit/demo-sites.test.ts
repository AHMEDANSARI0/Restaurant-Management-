import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0040_demo_sites.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/demo_sites.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/website/actions.ts"), "utf8");
const PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/website/page.tsx"), "utf8");
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcCalls: { name: string; args: unknown }[] = [];
let rpcReply: { data: unknown; error: { message: string } | null } = { data: null, error: null };
let tenantRows: { is_demo?: boolean; slug?: string; name?: string }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return rpcReply;
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: tenantRows[0] ?? null, error: null }),
          order: async () => ({ data: tenantRows, error: null }),
        }),
        order: async () => ({ data: tenantRows, error: null }),
      }),
    }),
  }),
}));

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn() }));

type DataModule = typeof import("../../apps/web/lib/website/data");
let data: DataModule;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  data = await import("../../apps/web/lib/website/data");
});

describe("0040 — demo sites migration", () => {
  it("combine list mein 0040 shamil hai", () => {
    expect(COMBINE).toContain("0040_demo_sites.sql");
  });

  it("teen demo tenants", () => {
    expect(SQL).toContain("'demo-desi'");
    expect(SQL).toContain("'demo-cafe'");
    expect(SQL).toContain("is_demo");
    expect(SQL.match(/is_demo/g)?.length ?? 0).toBeGreaterThan(1);
  });

  it("har site ke liye canonical sections", () => {
    for (const kind of ["hero", "featured-dishes", "about", "opening-hours", "faq", "cta"]) {
      expect(SQL).toContain(`'${kind}'`);
    }
  });

  it("theme preset preset ke mutabiq", () => {
    expect(SQL).toContain("when 'bbq' then 'desi_bbq'");
    expect(SQL).toContain("when 'cafe' then 'cafe'");
  });

  it("reset sirf demo tenant par chalta hai", () => {
    expect(SQL).toContain("demo reset sirf demo tenant par chalta hai");
    expect(SQL).toContain("'22023'");
  });

  it("reset sections soft-delete karta hai (delete nahi) aur naya version banata hai", () => {
    expect(SQL).toContain("update public.website_sections\n     set deleted_at = now()");
    expect(SQL).toContain("'demo reset'");
  });

  it("seed functions service_role ke liye, anon ke liye nahi", () => {
    expect(SQL).toContain("revoke all on function public.demo_site_seed(uuid, text, text, text, text) from public;");
    expect(SQL).toContain(
      "grant execute on function public.demo_site_seed(uuid, text, text, text, text) to service_role;",
    );
  });

  it("migration ke waqt hi seed chalta hai", () => {
    expect(SQL).toContain("perform public.demo_sites_seed();");
  });

  it("SQL suite teeno sites ke sections + reset check karti hai", () => {
    expect(SUITE).toContain("teen demo tenants nahi mile");
    expect(SUITE).toContain("reset ne version nahi banaya");
  });
});

describe("demo site helpers", () => {
  it("demo tenant par isDemo true + demo sites list", async () => {
    tenantRows = [
      { is_demo: true, slug: "demo-cafe", name: "Demo Cafe" },
      { is_demo: true, slug: "demo-desi", name: "Demo Desi BBQ" },
    ];

    const result = await data.loadDemoSites("11111111-1111-1111-1111-111111111111");
    expect(result.isDemo).toBe(true);
    expect(result.sites.map((site) => site.slug)).toContain("demo-cafe");
  });

  it("ghair-demo tenant par isDemo false", async () => {
    tenantRows = [{ is_demo: false, slug: "karachi-foods", name: "Karachi Foods" }];
    const result = await data.loadDemoSites("11111111-1111-1111-1111-111111111111");
    expect(result.isDemo).toBe(false);
  });

  it("reset RPC tenant id bhejta hai aur preset wapas karta hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { tenant_id: "11111111-1111-1111-1111-111111111111", preset: "cafe" }, error: null };

    const result = await data.resetDemoSite("11111111-1111-1111-1111-111111111111");
    expect(result).toEqual({ ok: true, preset: "cafe" });
    expect(rpcCalls[0]).toMatchObject({
      name: "demo_site_reset",
      args: { p: { tenant_id: "11111111-1111-1111-1111-111111111111" } },
    });
  });

  it("reset fail hone par ok:false (crash nahi)", async () => {
    rpcReply = { data: null, error: { message: "demo reset sirf demo tenant par chalta hai" } };
    const result = await data.resetDemoSite("11111111-1111-1111-1111-111111111111");
    expect(result.ok).toBe(false);
  });
});

describe("admin UI — demo card", () => {
  it("website page demo card sirf demo tenant par dikhata hai", () => {
    expect(PAGE).toContain("demo.isDemo ?");
    expect(PAGE).toContain("resetDemoSiteAction");
    expect(PAGE).toContain("/site/${site.slug}");
  });

  it("action audit + cache clear karta hai", () => {
    expect(ACTIONS).toContain('action: "website.demo_reset"');
    expect(ACTIONS).toContain("revalidateTag(siteTag(tenantSlug))");
  });

  it("audit label aur UI strings mojood hain", () => {
    expect(AUDIT).toContain('"website.demo_reset"');
    for (const key of ["Demo sites", "Demo site wapas asli shakal par", "Ek click mein demo site wapas asli shakal par"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0039_website_admin_w4.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const SECTION_SQL = fs.readFileSync(path.join(ROOT, "tests/security/website_admin_w4.sql"), "utf8");
const NAV = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
const WEBSITE_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/website/page.tsx"), "utf8");
const WEBSITE_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/website/actions.ts"), "utf8");
const REVIEWS_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/reviews/page.tsx"), "utf8");
const INBOX_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/inbox/page.tsx"), "utf8");
const MENU_MANAGER = fs.readFileSync(path.join(ROOT, "apps/web/components/menu/menu-manager.tsx"), "utf8");
const MENU_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/menu/actions.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");

// ---- mock supabase admin client (har test apna rpc jawab de sakta hai) ----
const rpcCalls: { name: string; args: unknown }[] = [];
let rpcReply: { data: unknown; error: { message: string } | null } = { data: null, error: null };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return rpcReply;
    },
  }),
}));

vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

type DataModule = typeof import("../../apps/web/lib/website/data");
let data: DataModule;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  data = await import("../../apps/web/lib/website/data");
});

const TENANT = "11111111-1111-1111-1111-111111111111";
const PAGE = "33333333-3333-3333-3333-333333333333";

describe("0039 migration — pack W4 ka schema", () => {
  it("combine list mein 0039 shamil hai", () => {
    expect(COMBINE).toContain("0039_website_admin_w4.sql");
  });

  it("site_branding table + RLS + select policy", () => {
    expect(SQL).toContain("create table if not exists public.site_branding");
    expect(SQL).toContain("alter table public.site_branding enable row level security");
    expect(SQL).toContain("create policy site_branding_select");
    expect(SQL).toContain("tenant_id = public.auth_tenant_id()");
  });

  it("brand colour sirf #rrggbb", () => {
    expect(SQL).toContain("brand_color ~ '^#[0-9a-fA-F]{6}$'");
  });

  it("images sirf https", () => {
    expect(SQL).toContain("v_url !~* '^https://'");
    expect(SQL).toContain("'22023'");
  });

  it("recipe link: recipe_note column + 300 char limit", () => {
    expect(SQL).toContain("add column if not exists recipe_note text");
    expect(SQL).toContain("menu_items_recipe_note_chk");
    expect(SQL).toContain("between 1 and 300");
  });

  it("menu_item_recipe_status recipe lines + note deta hai, price nahi chhedta", () => {
    expect(SQL).toContain("create or replace function public.menu_item_recipe_status(p_item uuid)");
    expect(SQL).toContain("from public.recipe_lines rl where rl.menu_item_id = p_item");
    expect(SQL).not.toContain("base_price_minor");
  });

  it("menu-media public bucket", () => {
    expect(SQL).toContain("values ('menu-media', 'menu-media', true)");
  });

  it("site_branding_save anon ko nahi, authenticated/service_role ko milta hai", () => {
    expect(SQL).toContain("revoke all on function public.site_branding_save(jsonb) from public;");
    expect(SQL).toContain(
      "grant execute on function public.site_branding_save(jsonb) to authenticated, service_role;",
    );
  });

  it("SQL suite (tests/security) brand save ka item-wise check karti hai", () => {
    expect(SECTION_SQL).toContain("http logo qabool ho gaya");
    expect(SECTION_SQL).toContain("branding ki % rows bani");
  });
});

describe("publish / rollback / versions", () => {
  it("publish RPC ko tenant + page + note bhejta hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { version: 4, status: "published" }, error: null };

    const result = await data.publishWebsitePage({
      tenantId: TENANT,
      pageId: PAGE,
      note: "naya hero",
      tenantSlug: "demo",
    });

    expect(result).toEqual({ ok: true, version: 4, status: "published" });
    expect(rpcCalls[0].name).toBe("website_publish");
    expect(rpcCalls[0].args).toMatchObject({
      p: { tenant_id: TENANT, page_id: PAGE, note: "naya hero" },
    });
  });

  it("schedule ke liye publish_at bhejta hai aur status scheduled wapas aata hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { version: 5, status: "scheduled" }, error: null };

    const when = new Date(Date.now() + 86_400_000).toISOString();
    const result = await data.publishWebsitePage({ tenantId: TENANT, pageId: PAGE, publishAt: when });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.status).toBe("scheduled");
    expect((rpcCalls[0].args as { p: { publish_at: string } }).p.publish_at).toBe(when);
  });

  it("publish fail hone par error code milta hai, throw nahi", async () => {
    rpcReply = { data: null, error: { message: "page not found" } };
    const result = await data.publishWebsitePage({ tenantId: TENANT, pageId: PAGE });
    expect(result.ok).toBe(false);
  });

  it("rollback version number bhejta hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { version: 7, restored_from: 3 }, error: null };

    const result = await data.rollbackWebsitePage({ tenantId: TENANT, pageId: PAGE, version: 3 });
    expect(result).toEqual({ ok: true, version: 7 });
    expect(rpcCalls[0].args).toMatchObject({ p: { version: 3 } });
  });

  it("version list published_at ko createdAt banati hai", async () => {
    rpcReply = {
      data: [{ version: 2, note: "doosra", published_at: "2026-11-01T10:00:00Z", sections: 4 }],
      error: null,
    };

    const versions = await data.loadWebsiteVersions(TENANT, PAGE);
    expect(versions[0]).toEqual({
      version: 2,
      note: "doosra",
      createdAt: "2026-11-01T10:00:00Z",
      sections: 4,
    });
  });

  it("version list khaali/fail hone par [] deti hai", async () => {
    rpcReply = { data: null, error: { message: "boom" } };
    expect(await data.loadWebsiteVersions(TENANT, PAGE)).toEqual([]);
  });
});

describe("branding", () => {
  it("khaali branding par null fields", async () => {
    rpcReply = { data: null, error: { message: "not found" } };
    const branding = await data.loadBranding(TENANT);
    expect(branding).toEqual({
      logoUrl: null,
      faviconUrl: null,
      appIconUrl: null,
      socialImageUrl: null,
      brandColor: null,
    });
  });

  it("save khaali strings ko khaali bhejta hai (null nahi) — RPC khud null banata hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { logo_url: "https://x.example.com/l.png", brand_color: "#c2410c" }, error: null };

    const result = await data.saveBranding(TENANT, { logoUrl: "https://x.example.com/l.png" });
    expect(result.ok).toBe(true);
    expect(rpcCalls[0].args).toMatchObject({
      p: { tenant_id: TENANT, logo_url: "https://x.example.com/l.png", brand_color: "" },
    });
  });

  it("http link par not_https error, ghalat colour par colour error", async () => {
    rpcReply = { data: null, error: { message: "branding images must be https links" } };
    expect(await data.saveBranding(TENANT, { logoUrl: "http://x/a.png" })).toEqual({
      ok: false,
      error: "not_https",
    });

    rpcReply = { data: null, error: { message: "brand colour must look like #c2410c" } };
    expect(await data.saveBranding(TENANT, { brandColor: "orange" })).toEqual({
      ok: false,
      error: "colour",
    });
  });
});

describe("reviews + inbox", () => {
  it("review list status filter bhejti hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: [], error: null };
    await data.loadReviews(TENANT, "pending");
    expect(rpcCalls[0]).toMatchObject({ name: "item_review_list", args: { p: { status: "pending" } } });
  });

  it("moderate review status + reply bhejta hai", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { ok: true }, error: null };
    const result = await data.moderateReview({ tenantId: TENANT, id: PAGE, status: "approved", reply: "Shukriya" });
    expect(result.ok).toBe(true);
    expect(rpcCalls[0].args).toMatchObject({ p: { status: "approved", reply: "Shukriya" } });
  });

  it("moderate fail hone par ok:false", async () => {
    rpcReply = { data: null, error: { message: "review not found" } };
    const result = await data.moderateReview({ tenantId: TENANT, id: PAGE, status: "hidden" });
    expect(result.ok).toBe(false);
  });

  it("inbox handle 'handled' status bhejta hai ('done' nahi)", async () => {
    rpcCalls.length = 0;
    rpcReply = { data: { ok: true }, error: null };
    await data.handleInboxMessage({ tenantId: TENANT, id: PAGE, status: "handled" });
    expect(rpcCalls[0].args).toMatchObject({ p: { status: "handled" } });
    expect(JSON.stringify(rpcCalls[0].args)).not.toContain('"done"');
  });
});

describe("admin UI — publish/branding/reviews/inbox", () => {
  it("website page par publish + rollback + branding form hai", () => {
    expect(WEBSITE_PAGE).toContain("publishPageAction");
    expect(WEBSITE_PAGE).toContain("rollbackPageAction");
    expect(WEBSITE_PAGE).toContain("saveBrandingAction");
    expect(WEBSITE_PAGE).toContain("loadWebsiteVersions");
  });

  it("publish action audit likhta hai aur cache clear karta hai", () => {
    expect(WEBSITE_ACTIONS).toContain('action: publishAt ? "website.page_scheduled" : "website.page_published"');
    expect(WEBSITE_ACTIONS).toContain('action: "website.page_rollback"');
    expect(WEBSITE_ACTIONS).toContain('action: "website.branding_save"');
    expect(WEBSITE_ACTIONS).toContain("isHttpsUrl");
  });

  it("nav mein Reviews aur Inbox hain, unique icons ke saath", () => {
    expect(NAV).toMatch(/label: "Reviews"[\s\S]{0,80}icon: "star"/);
    expect(NAV).toMatch(/label: "Inbox"[\s\S]{0,80}icon: "mail"/);
  });

  it("reviews page status tabs + reply field dikhata hai", () => {
    expect(REVIEWS_PAGE).toContain("moderateReviewAction");
    expect(REVIEWS_PAGE).toContain('name="reply"');
  });

  it("inbox page WhatsApp jawab ka link banata hai", () => {
    expect(INBOX_PAGE).toContain("wa.me");
    expect(INBOX_PAGE).toContain("handleInboxAction");
  });

  it("menu editor mein recipe note field hai aur action use save karta hai", () => {
    expect(MENU_MANAGER).toContain('name="recipeNote"');
    expect(MENU_ACTIONS).toContain("recipe_note:");
  });

  it("naye audit actions ki dictionary entries mojood hain", () => {
    for (const key of [
      "website.page_published",
      "website.page_scheduled",
      "website.page_rollback",
      "website.branding_save",
    ]) {
      expect(AUDIT).toContain(`"${key}"`);
    }
  });

  it("nayi UI strings ui.json mein en + Urdu script ke saath hain", () => {
    for (const key of [
      "Publish & versions",
      "Branding & links",
      "Recipe card note",
      "Reviews",
      "Inbox",
      "Brand colour (#rrggbb)",
    ]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0045_tenant_offboarding.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/tenant_offboarding.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const LIB = fs.readFileSync(path.join(ROOT, "apps/web/lib/platform/offboarding.ts"), "utf8");
const DATA_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/data/page.tsx"), "utf8");
const DATA_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/data/actions.ts"), "utf8");
const BUNDLE_ROUTE = fs.readFileSync(path.join(ROOT, "apps/web/app/api/admin/export/bundle/route.ts"), "utf8");
const PLATFORM_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/actions.ts"), "utf8");
const DETAIL = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/tenants/[id]/page.tsx"), "utf8");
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
      if (reply === "too_much") return { data: null, error: { message: "credit note invoice ki raqam se zyada hai" } };
      if (reply === "bad_amount") return { data: null, error: { message: "credit note ki raqam 0 se zyada honi chahiye" } };
      if (reply === "slug") return { data: null, error: { message: "wipe ke liye tenant ka slug confirm karein" } };
      return { data: reply ?? null, error: null };
    },
  }),
}));

let off: typeof import("../../apps/web/lib/platform/offboarding");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  off = await import("../../apps/web/lib/platform/offboarding");
});

const TENANT = "11111111-1111-1111-1111-111111111111";
const INVOICE = "44444444-4444-4444-4444-444444444444";

describe("0045 — credit notes, export, offboard", () => {
  it("combine list mein 0045 shamil hai", () => {
    expect(COMBINE).toContain("0045_tenant_offboarding.sql");
  });

  it("credit note immutable hai", () => {
    expect(SQL).toContain("create table if not exists public.credit_notes");
    expect(SQL).toContain("create or replace function public.block_credit_note_change()");
    expect(SQL).toContain("create trigger credit_notes_immutable");
  });

  it("credit note invoice ki raqam se zyada nahi", () => {
    expect(SQL).toContain("v_already + v_amount > v_invoice_amount");
    expect(SQL).toContain("wajah likhna zaroori hai");
  });

  it("export mein personal + business dono hain, plan_id nahi", () => {
    expect(SQL).toContain("to_jsonb(t) - 'plan_id'");
    for (const key of ["'branches'", "'staff'", "'menu_items'", "'order_summary'", "'invoices'", "'credit_notes'"]) {
      expect(SQL, key).toContain(key);
    }
  });

  it("offboard do mode: anonymise aur wipe", () => {
    expect(SQL).toContain("v_mode not in ('anonymise', 'wipe')");
    expect(SQL).toContain("v_confirm is distinct from v_slug");
  });

  it("orders kabhi delete nahi hote (no-delete rule ka ehtraam)", () => {
    expect(SQL).toContain("orders aur invoices financial record hain");
    expect(SQL).not.toContain("delete from public.orders");
    expect(SQL).not.toContain("delete from public.tenants");
  });

  it("SQL suite credit note limits, export aur dono modes cover karti hai", () => {
    expect(SUITE).toContain("invoice se zyada credit note qabool ho gaya");
    expect(SUITE).toContain("credit note badal gayi");
    expect(SUITE).toContain("export mein plan_id (internal) chala gaya");
    expect(SUITE).toContain("wipe bina confirm chala gaya");
    expect(SUITE).toContain("anonymise ke baad staff active hai");
  });
});

describe("credit helpers", () => {
  it("total + net", () => {
    const notes = [{ amountMinor: 100_000 }, { amountMinor: 49_900 }];
    expect(off.creditTotal(notes)).toBe(149_900);
    expect(off.netInvoiceMinor(499_900, notes)).toBe(350_000);
  });

  it("net kabhi negative nahi", () => {
    expect(off.netInvoiceMinor(10_000, [{ amountMinor: 99_000 }])).toBe(0);
  });

  it("kinds aur modes fixed", () => {
    expect(off.CREDIT_KINDS).toEqual(["refund", "discount", "goodwill"]);
    expect(off.OFFBOARD_MODES.map((mode) => mode.mode)).toEqual(["anonymise", "wipe"]);
  });

  it("har mode ka hint maujood hai", () => {
    for (const option of off.OFFBOARD_MODES) {
      expect(option.hint.length).toBeGreaterThan(10);
      expect(UI[option.label], option.label).toBeTruthy();
      expect(UI[option.hint], option.hint).toBeTruthy();
    }
  });
});

describe("offboarding data layer", () => {
  it("credit note list mapping", async () => {
    rpcReplies.credit_note_list = [
      {
        id: "c1",
        tenant_id: TENANT,
        invoice_id: INVOICE,
        amount_minor: 100000,
        kind: "refund",
        reason: "do din down",
        method: "jazzcash",
        created_at: "2026-11-30T10:00:00Z",
      },
    ];

    const notes = await off.loadCreditNotes(TENANT);
    expect(notes[0].amountMinor).toBe(100000);
    expect(notes[0].kind).toBe("refund");
    expect(notes[0].method).toBe("jazzcash");
  });

  it("credit note error mapping", async () => {
    rpcReplies.credit_note_create = "too_much";
    expect((await off.createCreditNote({ tenantId: TENANT, amountMinor: 999_999, kind: "refund", reason: "zyada" })).error).toBe(
      "too_much",
    );

    rpcReplies.credit_note_create = "bad_amount";
    expect((await off.createCreditNote({ tenantId: TENANT, amountMinor: 0, kind: "refund", reason: "x" })).error).toBe(
      "bad_amount",
    );

    rpcReplies.credit_note_create = "error";
    expect((await off.createCreditNote({ tenantId: TENANT, amountMinor: 100, kind: "refund", reason: "x" })).error).toBe(
      "create_failed",
    );
  });

  it("credit note success par id", async () => {
    rpcCalls.length = 0;
    rpcReplies.credit_note_create = { id: "c9", amount_minor: 1000, kind: "goodwill" };
    const result = await off.createCreditNote({
      tenantId: TENANT,
      amountMinor: 1000,
      kind: "goodwill",
      reason: "  shukriya  ",
    });
    expect(result).toEqual({ ok: true, id: "c9" });
    expect(rpcCalls[0].args).toMatchObject({ p: { reason: "shukriya", amount_minor: 1000 } });
  });

  it("offboard slug mismatch + fail", async () => {
    rpcReplies.tenant_offboard = "slug";
    expect((await off.offboardTenant({ tenantId: TENANT, mode: "wipe", reason: "spam" })).error).toBe("slug_mismatch");

    rpcReplies.tenant_offboard = "error";
    expect((await off.offboardTenant({ tenantId: TENANT, mode: "anonymise", reason: "spam" })).error).toBe(
      "offboard_failed",
    );
  });

  it("offboard success orders kept wapas deta hai", async () => {
    rpcReplies.tenant_offboard = { deleted: true, orders_kept: 812 };
    const result = await off.offboardTenant({ tenantId: TENANT, mode: "wipe", reason: "spam", confirmSlug: "abc" });
    expect(result).toEqual({ ok: true, deleted: true, ordersKept: 812 });
  });

  it("export fail par null", async () => {
    rpcReplies.tenant_export = "error";
    expect(await off.exportTenant(TENANT)).toBeNull();
  });

  it("export success par bundle", async () => {
    rpcReplies.tenant_export = { tenant: { slug: "demo" }, menu_items: [] };
    const bundle = await off.exportTenant(TENANT);
    expect(bundle).toMatchObject({ menu_items: [] });
  });

  it("lib mein Roman Urdu nahi (sirf DB error match)", () => {
    expect(LIB).not.toMatch(/"(kabhi|poora|wapas|band karein)"/);
  });
});

describe("UI wiring — 47.5", () => {
  it("owner data page: export link, credit notes, offboard request", () => {
    expect(DATA_PAGE).toContain("/api/admin/export/bundle");
    expect(DATA_PAGE).toContain("loadCreditNotes");
    expect(DATA_PAGE).toContain("requestOffboardAction");
    expect(DATA_ACTIONS).toContain('action: "tenant.offboard_requested"');
  });

  it("export bundle route session se tenant leta hai (URL se nahi)", () => {
    expect(BUNDLE_ROUTE).toContain("resolveAdminScope");
    expect(BUNDLE_ROUTE).toContain("scope.tenantId");
    expect(BUNDLE_ROUTE).toContain("mera-data-");
    expect(BUNDLE_ROUTE).toContain('action: "tenant.data_exported"');
  });

  it("platform actions mein credit + offboard", () => {
    expect(PLATFORM_ACTIONS).toContain("creditNoteAction");
    expect(PLATFORM_ACTIONS).toContain("offboardTenantAction");
    expect(PLATFORM_ACTIONS).toContain('action: "billing.credit_note"');
    expect(PLATFORM_ACTIONS).toContain('action: "tenant.offboarded"');
  });

  it("tenant detail page par credit note aur offboard forms", () => {
    expect(DETAIL).toContain("creditNoteAction");
    expect(DETAIL).toContain("offboardTenantAction");
    expect(DETAIL).toContain("OFFBOARD_MODES");
  });

  it("nav + audit labels", () => {
    expect(NAV).toContain('label: "Mera data"');
    expect(AUDIT).toContain('"billing.credit_note"');
    expect(AUDIT).toContain('"tenant.data_exported"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Mera data", "Apna data lein", "Maaf ki gayi raqam", "Band karein", "Data mita dein"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

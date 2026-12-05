import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0049_site_payment.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/site_payment.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const LIB = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/payment.ts"), "utf8");
const DONE = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/[token]/page.tsx"), "utf8");
const CLAIM = fs.readFileSync(path.join(ROOT, "apps/web/components/public/bill-claim.tsx"), "utf8");
const QUEUE = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/payment-claims/page.tsx"), "utf8");
const CLAIMS = fs.readFileSync(path.join(ROOT, "apps/web/lib/claims/claims.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcReplies: Record<string, unknown> = {};
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const value = rpcReplies[name];
      if (value === "error") return { data: null, error: { message: "boom" } };
      return { data: value ?? null, error: null };
    },
  }),
}));

let mod: typeof import("../../apps/web/lib/website/payment");

beforeAll(async () => {
  mod = await import("../../apps/web/lib/website/payment");
});

describe("48.4 migration", () => {
  it("site_payment_view sirf online methods deta hai (cash/cod nahi)", () => {
    expect(SQL).toContain("create or replace function public.site_payment_view(p_tenant_slug text, p_token uuid)");
    expect(SQL).toContain("pm.code in ('wallet_transfer', 'card')");
    expect(SQL).not.toContain("'cod'");
  });

  it("order usi restaurant ka hona zaroori hai", () => {
    expect(SQL).toMatch(/where public_token = p_token and tenant_id = v_tenant\.id/);
    expect(SQL).toContain("order not found");
  });

  it("queue ab source + phone bhi deti hai", () => {
    expect(SQL).toContain("'source', o.source");
    expect(SQL).toContain("'customer_phone', o.customer_phone");
    expect(COMBINE).toContain("0049_site_payment.sql");
  });

  it("koi gateway nahi — sirf dawa (claim) ka raasta", () => {
    expect(SQL).toContain("Paisa sirf confirm hone par likha jata hai");
    expect(SQL).not.toMatch(/stripe|payfast|jazzcash_api|easypaisa_api/i);
  });
});

describe("48.4 SQL suite", () => {
  it("scope, methods filter, TID reuse aur queue cover karti hai", () => {
    expect(SUITE).toContain("dusre tenant ne order dekh liya");
    expect(SUITE).toContain("methods filter nahi hua");
    expect(SUITE).toContain("aik hi TID do order par chali gayi");
    expect(SUITE).toContain("dawa banne par paisa likh diya gaya");
    expect(SUITE).toContain("queue mein source nahi");
  });
});

describe("48.4 loader", () => {
  it("bill + order source + methods map karta hai", async () => {
    rpcReplies.site_payment_view = {
      order_number: 7,
      currency: "PKR",
      currency_exponent: 2,
      total_minor: 200000,
      paid_minor: 0,
      due_minor: 200000,
      claim_allowed: true,
      methods: [{ code: "wallet_transfer", name: "JazzCash" }],
      claim: null,
      order_source: "website",
    };

    const payment = await mod.loadSitePayment("pay-suite", "123e4567-e89b-12d3-a456-426614174000");
    expect(payment.orderSource).toBe("website");
    expect(payment.onlineMethods).toEqual([{ code: "wallet_transfer", name: "JazzCash" }]);
    expect(payment.bill?.dueMinor).toBe(200000);
    expect(payment.bill?.orderNumber).toBe(7);
  });

  it("galat token ya error par khaali haal (page crash nahi)", async () => {
    expect((await mod.loadSitePayment("x", "not-a-token")).bill).toBeNull();
    rpcReplies.site_payment_view = "error";
    const failed = await mod.loadSitePayment("x", "123e4567-e89b-12d3-a456-426614174000");
    expect(failed.bill).toBeNull();
    expect(failed.onlineMethods).toEqual([]);
  });
});

describe("48.4 UI wiring", () => {
  it("confirmation page payment section dikhati hai", () => {
    expect(DONE).toContain("loadSitePayment");
    expect(DONE).toContain("<BillClaim");
    expect(DONE).toContain('audience="online"');
  });

  it("BillClaim online audience ke liye alag copy deta hai", () => {
    expect(CLAIM).toContain('audience = "table"');
    expect(CLAIM).toContain("Restaurant aap ki payment check kar raha hai");
  });

  it("admin queue website ka badge aur phone dikhati hai", () => {
    expect(QUEUE).toContain('row.source === "website"');
    expect(QUEUE).toContain("row.customerPhone");
    expect(CLAIMS).toContain("source: raw.source");
    expect(CLAIMS).toContain("customerPhone: raw.customer_phone");
  });
});

describe("48.4 honest wording", () => {
  const KEY =
    "Agar aap ne JazzCash / bank se paisa bhej diya hai to reference likh dein. Paisa tabhi maana jayega jab restaurant apne account mein dekh kar confirm karega — jhoot bolne se bill kam nahi hota.";

  it("guest ko saaf batata hai ke paisa confirm hone par hi maana jayega", () => {
    expect(DONE).toContain("reference likh dein");
    expect(UI[KEY]?.en).toContain("only counts once the restaurant sees it");
    expect(UI[KEY]?.ur.length).toBeGreaterThan(10);
  });

  it("jahan online methods nahi, wahan saaf keh rahe hain", () => {
    const key = "Is restaurant ne online payment ke tareeqe chalu nahi kiye — paisa rider/counter par dein.";
    expect(UI[key]?.en).toBeTruthy();
    expect(UI[key]?.ur).toBeTruthy();
  });

  it("naye strings Urdu ke saath", () => {
    for (const key of ["Online payment", "Website order", "Restaurant aap ki payment check kar raha hai — thora intezaar karein."]) {
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });

  it("kisi bhi jagah 'payment ho gaya' ka jhoota dawa nahi", () => {
    expect(CLAIM).not.toContain("Payment ho gaya");
    expect(DONE).not.toContain("payment ho gaya");
  });
});

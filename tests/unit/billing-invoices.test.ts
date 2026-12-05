import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0042_billing_invoices.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/billing_invoices.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/actions.ts"), "utf8");
const DETAIL = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/tenants/[id]/page.tsx"), "utf8");
const MONEY = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/billing/page.tsx"), "utf8");
const TENANT_BILLING = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/billing/page.tsx"), "utf8");
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcCalls: { name: string; args: unknown }[] = [];
const rpcReplies: Record<string, unknown> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      const reply = rpcReplies[name];
      if (reply === "error") return { data: null, error: { message: "invoice not found" } };
      if (reply === "free") return { data: null, error: { message: "plan ki qeemat 0 hai" } };
      if (reply === "void") return { data: null, error: { message: "void invoice pay nahi hoti" } };
      return { data: reply ?? null, error: null };
    },
  }),
}));

let inv: typeof import("../../apps/web/lib/billing/invoices");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  inv = await import("../../apps/web/lib/billing/invoices");
});

const TENANT = "11111111-1111-1111-1111-111111111111";
const INVOICE = "44444444-4444-4444-4444-444444444444";

describe("0042 — invoices + dunning + MRR", () => {
  it("combine list mein 0042 shamil hai", () => {
    expect(COMBINE).toContain("0042_billing_invoices.sql");
  });

  it("invoice table + unique per month", () => {
    expect(SQL).toContain("create table if not exists public.subscription_invoices");
    expect(SQL).toContain("unique (tenant_id, period_start)");
    expect(SQL).toContain("constraint subscription_invoices_period_chk check (period_end >= period_start)");
  });

  it("dunning rows delete nahi hoti", () => {
    expect(SQL).toContain("create or replace function public.block_dunning_delete()");
    expect(SQL).toContain("create trigger dunning_no_delete");
  });

  it("paisa sirf subscription_invoice_pay se paid hota hai", () => {
    expect(SQL).toContain("create or replace function public.subscription_invoice_pay(p jsonb)");
    expect(SQL).toContain("set status = case when v_method = 'waived' then 'waived' else 'paid' end");
  });

  it("payment ke baad plan ki tareekh aage + past_due khatam", () => {
    expect(SQL).toContain("current_period_end = now() + interval '1 month'");
    expect(SQL).toContain("past_due_since = null");
  });

  it("free plan par invoice nahi banti", () => {
    expect(SQL).toContain("plan ki qeemat 0 hai");
  });

  it("MRR summary mein wasooli + baqi dono", () => {
    expect(SQL).toContain("'collected_30d_minor'");
    expect(SQL).toContain("'outstanding_minor'");
    expect(SQL).toContain("'trials_ending_7d'");
  });

  it("SQL suite late invoice, dunning, paid, MRR sab cover karti hai", () => {
    expect(SUITE).toContain("dunning queue mein invoice nahi aayi");
    expect(SUITE).toContain("dobara payment par already_paid nahi aya");
    expect(SUITE).toContain("MRR 0 hai jabke Basic active hai");
  });
});

describe("invoice helpers", () => {
  it("invoice tone: paid / overdue / open / void / waived", () => {
    expect(inv.invoiceTone("paid", 0)).toBe("paid");
    expect(inv.invoiceTone("void", 5)).toBe("void");
    expect(inv.invoiceTone("waived", 5)).toBe("waived");
    expect(inv.invoiceTone("sent", 3)).toBe("overdue");
    expect(inv.invoiceTone("sent", 0)).toBe("open");
  });

  it("due label sirf late invoice par bolta hai", () => {
    expect(inv.dueLabel(3, "sent")).toBe("3 din late");
    expect(inv.dueLabel(0, "sent")).toBe("");
    expect(inv.dueLabel(9, "paid")).toBe("");
  });

  it("dunning ka agla qadam: pehle WhatsApp, phir call", () => {
    expect(inv.nextDunningStep(0)).toBe("whatsapp");
    expect(inv.nextDunningStep(1)).toBe("whatsapp");
    expect(inv.nextDunningStep(2)).toBe("call");
  });

  it("payment methods fixed list", () => {
    expect(inv.PAYMENT_METHODS).toEqual(["cash", "bank", "jazzcash", "card", "waived"]);
  });
});

describe("invoice data layer", () => {
  it("list camelCase mein aati hai", async () => {
    rpcReplies.subscription_invoice_list = [
      {
        id: INVOICE,
        period_start: "2026-12-01",
        period_end: "2026-12-31",
        amount_minor: 499900,
        currency: "PKR",
        status: "sent",
        due_at: "2026-12-08T00:00:00Z",
        paid_at: null,
        paid_minor: null,
        method: null,
        reference: null,
        days_overdue: 4,
        dunning: 2,
      },
    ];

    const rows = await inv.loadInvoices(TENANT);
    expect(rows[0].amountMinor).toBe(499900);
    expect(rows[0].daysOverdue).toBe(4);
    expect(rows[0].dunning).toBe(2);
    expect(rows[0].status).toBe("sent");
  });

  it("generate free plan par error code deta hai", async () => {
    rpcReplies.subscription_invoice_generate = "free";
    const result = await inv.generateInvoice({ tenantId: TENANT });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("free_plan");
  });

  it("pay RPC ke args + already_paid", async () => {
    rpcCalls.length = 0;
    rpcReplies.subscription_invoice_pay = { status: "paid", already_paid: true, paid_minor: 499900 };

    const result = await inv.payInvoice({ tenantId: TENANT, invoiceId: INVOICE, method: "jazzcash", reference: "JC-1" });
    expect(result).toEqual({ ok: true, status: "paid", alreadyPaid: true });
    expect(rpcCalls[0]).toMatchObject({
      name: "subscription_invoice_pay",
      args: { p: { method: "jazzcash", reference: "JC-1" } },
    });
  });

  it("void invoice par saaf error", async () => {
    rpcReplies.subscription_invoice_pay = "void";
    const result = await inv.payInvoice({ tenantId: TENANT, invoiceId: INVOICE, method: "cash" });
    expect(result).toEqual({ ok: false, error: "void" });
  });

  it("dunning log attempts wapas karta hai", async () => {
    rpcCalls.length = 0;
    rpcReplies.dunning_log = { attempts: 3, channel: "call" };

    const result = await inv.logDunning({ tenantId: TENANT, invoiceId: INVOICE, channel: "call", outcome: "promised" });
    expect(result).toEqual({ ok: true, attempts: 3 });
    expect(rpcCalls[0].args).toMatchObject({ p: { channel: "call", outcome: "promised" } });
  });

  it("MRR summary safe default deta hai", async () => {
    rpcReplies.mrr_summary = null;
    const summary = await inv.loadMrrSummary();
    expect(summary.mrrMinor).toBe(0);
    expect(summary.overdueInvoices).toBe(0);
  });
});

describe("UI wiring — invoices", () => {
  it("platform tenant page par invoice banao + paid mark", () => {
    expect(DETAIL).toContain("generateInvoiceAction");
    expect(DETAIL).toContain("payInvoiceAction");
    expect(DETAIL).toContain('name="method"');
  });

  it("platform money page dunning queue dikhata hai", () => {
    expect(MONEY).toContain("loadDunningQueue");
    expect(MONEY).toContain("logDunningAction");
    expect(MONEY).toContain("loadMrrSummary");
  });

  it("tenant billing page apne bills dekhta hai", () => {
    expect(TENANT_BILLING).toContain("loadInvoices");
    expect(TENANT_BILLING).toContain("invoiceTone");
  });

  it("actions audit likhte hain", () => {
    expect(ACTIONS).toContain('action: "billing.invoice_generated"');
    expect(ACTIONS).toContain('action: "billing.invoice_paid"');
    expect(ACTIONS).toContain('action: "billing.dunning_logged"');
    expect(AUDIT).toContain('"billing.invoice_paid"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Money", "Invoices", "Yaad dilana", "Paid mark karein", "Bills"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

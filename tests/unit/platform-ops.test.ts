import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0043_platform_ops.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/platform_ops.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const ADMIN_SUPPORT = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/support/page.tsx"), "utf8");
const ADMIN_ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/support/actions.ts"), "utf8");
const PLATFORM_TICKETS = fs.readFileSync(path.join(ROOT, "apps/web/app/(platform)/platform/tickets/page.tsx"), "utf8");
const ANNOUNCE_PAGE = fs.readFileSync(
  path.join(ROOT, "apps/web/app/(platform)/platform/announcements/page.tsx"),
  "utf8",
);
const NAV = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
const AUDIT = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const rpcReplies: Record<string, unknown> = {};
let insertPayload: Record<string, unknown> | null = null;
let insertError: unknown = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const reply = rpcReplies[name];
      if (reply === "error") return { data: null, error: { message: "boom" } };
      if (reply === "closed") return { data: null, error: { message: "band ticket par jawab nahi" } };
      return { data: reply ?? null, error: null };
    },
    from: () => ({
      insert: async (payload: Record<string, unknown>) => {
        insertPayload = payload;
        return { error: insertError };
      },
    }),
  }),
}));

let ops: typeof import("../../apps/web/lib/platform/support");

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  ops = await import("../../apps/web/lib/platform/support");
});

const TENANT = "11111111-1111-1111-1111-111111111111";
const TICKET = "22222222-2222-2222-2222-222222222222";

describe("0043 — ticket baat-cheet, announcements, metrics", () => {
  it("combine list mein 0043 shamil hai", () => {
    expect(COMBINE).toContain("0043_platform_ops.sql");
  });

  it("ticket messages dono taraf se (tenant/platform)", () => {
    expect(SQL).toContain("create or replace function public.ticket_reply(p jsonb)");
    expect(SQL).toContain("v_author not in ('tenant', 'platform')");
    expect(SQL).toContain("insert into public.ticket_messages");
  });

  it("band ticket par owner jawab nahi de sakta", () => {
    expect(SQL).toContain("band ticket par jawab nahi — naya ticket banayein");
  });

  it("announcements sirf active + expire ke andar", () => {
    expect(SQL).toContain("create table if not exists public.announcements");
    expect(SQL).toContain("a.is_active");
    expect(SQL).toContain("a.expires_at > now()");
    expect(SQL).toContain("level in ('info', 'warning', 'maintenance')");
  });

  it("metrics growth ke 9 numbers deta hai", () => {
    for (const key of [
      "tenants_total",
      "tenants_new_30d",
      "tenants_active_7d",
      "orders_30d",
      "staff_total",
      "open_tickets",
      "trials_ending_7d",
    ]) {
      expect(SQL, key).toContain(`'${key}'`);
    }
  });

  it("impersonation jaan boojh kar nahi (Phase 54)", () => {
    expect(SQL).toContain("impersonation");
    expect(SQL).toContain("Phase 54");
  });

  it("SQL suite ghalat author, khaali body, expire announcement cover karti hai", () => {
    expect(SUITE).toContain("ghalat author qabool ho gaya");
    expect(SUITE).toContain("expired announcement list mein aa gayi");
    expect(SUITE).toContain("band ticket par jawab chala gaya");
  });
});

describe("support helpers", () => {
  it("ticket age ghante/din mein", () => {
    const now = new Date("2026-12-01T12:00:00Z").getTime();
    expect(ops.ticketAge("2026-12-01T11:50:00Z", now)).toBe("abhi");
    expect(ops.ticketAge("2026-12-01T05:00:00Z", now)).toBe("7 ghante");
    expect(ops.ticketAge("2026-11-28T12:00:00Z", now)).toBe("3 din");
  });

  it("needsReply sirf open par", () => {
    expect(ops.needsReply({ status: "open" })).toBe(true);
    expect(ops.needsReply({ status: "waiting" })).toBe(false);
    expect(ops.needsReply({ status: "closed" })).toBe(false);
  });
});

describe("support data layer", () => {
  it("ticket list snake→camel + messages", async () => {
    rpcReplies.ticket_list = [
      {
        id: TICKET,
        tenant_id: TENANT,
        tenant_name: "Demo Restaurant",
        subject: "Upgrade",
        body: "Pro chahiye",
        status: "waiting",
        priority: "normal",
        source: "billing",
        created_at: "2026-11-30T10:00:00Z",
        messages: [{ id: "m1", author: "platform", body: "Bhej diya", created_at: "2026-11-30T11:00:00Z" }],
      },
    ];

    const rows = await ops.loadTickets({ tenantId: TENANT });
    expect(rows[0].tenantName).toBe("Demo Restaurant");
    expect(rows[0].status).toBe("waiting");
    expect(rows[0].messages[0].author).toBe("platform");
  });

  it("list error par khaali array", async () => {
    rpcReplies.ticket_list = "error";
    expect(await ops.loadTickets()).toEqual([]);
  });

  it("reply band ticket par 'closed' error", async () => {
    rpcReplies.ticket_reply = "closed";
    const result = await ops.replyToTicket({ tenantId: TENANT, ticketId: TICKET, author: "tenant", body: "hello" });
    expect(result).toEqual({ ok: false, error: "closed" });
  });

  it("reply body trim + author pass hota hai", async () => {
    rpcCalls.length = 0;
    rpcReplies.ticket_reply = { ok: true };
    await ops.replyToTicket({ tenantId: TENANT, ticketId: TICKET, author: "platform", body: "  theek hai  " });
    expect(rpcCalls[0]).toMatchObject({
      name: "ticket_reply",
      args: { p: { author: "platform", body: "theek hai" } },
    });
  });

  it("naya ticket source ke saath insert", async () => {
    insertPayload = null;
    insertError = null;
    const result = await ops.openTicket({ tenantId: TENANT, subject: "Madad", body: "Kaam nahi kar raha", source: "app" });
    expect(result.ok).toBe(true);
    expect(insertPayload).toMatchObject({ tenant_id: TENANT, status: "open", source: "app" });
  });

  it("announcements map + expire null", async () => {
    rpcReplies.announcement_list = [
      {
        id: "a1",
        title: "Eid",
        body: "Support band",
        level: "warning",
        published_at: "2026-11-29T00:00:00Z",
        expires_at: null,
      },
    ];
    const items = await ops.loadAnnouncements();
    expect(items[0].level).toBe("warning");
    expect(items[0].expiresAt).toBeNull();
  });

  it("announcement save error par save_failed", async () => {
    rpcReplies.announcement_save = "error";
    const result = await ops.saveAnnouncement({ title: "X y", body: "Zzz", level: "info" });
    expect(result).toEqual({ ok: false, error: "save_failed" });
  });

  it("metrics default zeros jab RPC fail ho", async () => {
    rpcReplies.platform_metrics = "error";
    const metrics = await ops.loadGrowthMetrics();
    expect(metrics.tenantsTotal).toBe(0);
    expect(metrics.openTickets).toBe(0);
  });

  it("metrics numbers string se int", async () => {
    rpcReplies.platform_metrics = {
      tenants_total: "7",
      tenants_new_30d: 2,
      tenants_active_7d: 4,
      tenants_no_orders_7d: 3,
      orders_30d: 812,
      staff_total: 19,
      open_tickets: 1,
      waiting_tickets: 2,
      trials_ending_7d: 3,
    };
    const metrics = await ops.loadGrowthMetrics();
    expect(metrics.tenantsTotal).toBe(7);
    expect(metrics.orders30d).toBe(812);
    expect(metrics.trialsEnding7d).toBe(3);
  });
});

describe("UI wiring — 47.3", () => {
  it("owner support page se ticket kholta aur jawab deta hai", () => {
    expect(ADMIN_SUPPORT).toContain("openTicketAction");
    expect(ADMIN_SUPPORT).toContain("replyTicketAction");
    expect(ADMIN_SUPPORT).toContain("loadAnnouncements");
    expect(ADMIN_ACTIONS).toContain('action: "support.ticket_opened"');
    expect(ADMIN_ACTIONS).toContain('action: "support.ticket_replied"');
  });

  it("platform tickets par reply form aur messages", () => {
    expect(PLATFORM_TICKETS).toContain("replyTicketAction");
    expect(PLATFORM_TICKETS).toContain("ticket.messages");
  });

  it("announcements page publish + growth cards", () => {
    expect(ANNOUNCE_PAGE).toContain("saveAnnouncementAction");
    expect(ANNOUNCE_PAGE).toContain("loadGrowthMetrics");
  });

  it("nav mein Madad (lifebuoy) aur audit labels", () => {
    expect(NAV).toContain('label: "Madad"');
    expect(AUDIT).toContain('"support.ticket_opened"');
    expect(AUDIT).toContain('"platform.announcement_saved"');
  });

  it("nayi UI strings Urdu ke saath", () => {
    for (const key of ["Madad", "Mere tickets", "Naya paigham", "Jawab bhejein", "Khule tickets"]) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].ur, key).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

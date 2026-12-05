import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 47.3 — support baat-cheet, announcements aur growth numbers.
 * Ticket ka poora silsila DB mein rehta hai (messages delete nahi hote).
 */

export type TicketMessage = { id: string; author: string; body: string; createdAt: string };

export type SupportTicket = {
  id: string;
  tenantId: string;
  tenantName: string;
  subject: string;
  body: string | null;
  status: "open" | "waiting" | "closed";
  priority: string;
  source: string;
  createdAt: string;
  messages: TicketMessage[];
};

export type Announcement = {
  id: string;
  title: string;
  body: string;
  level: "info" | "warning" | "maintenance";
  publishedAt: string;
  expiresAt: string | null;
};

export type GrowthMetrics = {
  tenantsTotal: number;
  tenantsNew30d: number;
  tenantsActive7d: number;
  tenantsNoOrders7d: number;
  orders30d: number;
  staffTotal: number;
  openTickets: number;
  waitingTickets: number;
  trialsEnding7d: number;
};

/** Kitne ghante pehle ka paigham — list mein saaf nazar aaye. */
export function ticketAge(createdAt: string, now = Date.now()): string {
  const diffMs = Math.max(0, now - new Date(createdAt).getTime());
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 1) return "abhi";
  if (hours < 24) return `${hours} ghante`;
  return `${Math.floor(hours / 24)} din`;
}

/** Kis ticket par platform ka jawab baqi hai. */
export function needsReply(ticket: { status: string }): boolean {
  return ticket.status === "open";
}

export async function loadTickets(input?: {
  tenantId?: string | null;
  status?: "open" | "waiting" | "closed" | null;
}): Promise<SupportTicket[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ticket_list", {
    p: { tenant_id: input?.tenantId ?? "", status: input?.status ?? "", limit: 100 },
  });

  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    tenantId: row.tenant_id as string,
    tenantName: (row.tenant_name as string | null) ?? "",
    subject: row.subject as string,
    body: (row.body as string | null) ?? null,
    status: (row.status as SupportTicket["status"]) ?? "open",
    priority: (row.priority as string | null) ?? "normal",
    source: (row.source as string | null) ?? "app",
    createdAt: row.created_at as string,
    messages: ((row.messages as Record<string, unknown>[] | null) ?? []).map((message) => ({
      id: message.id as string,
      author: message.author as string,
      body: message.body as string,
      createdAt: message.created_at as string,
    })),
  }));
}

export async function replyToTicket(input: {
  tenantId: string;
  ticketId: string;
  author: "tenant" | "platform";
  body: string;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("ticket_reply", {
    p: {
      tenant_id: input.tenantId,
      ticket_id: input.ticketId,
      author: input.author,
      body: input.body.trim().slice(0, 2000),
    },
  });

  if (error) {
    const message = (error?.message ?? "").toLowerCase();
    return { ok: false, error: message.includes("band ticket") ? "closed" : "reply_failed" };
  }

  return { ok: true };
}

export async function openTicket(input: {
  tenantId: string;
  subject: string;
  body: string;
  source?: "app" | "billing" | "email" | "phone";
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.from("support_tickets").insert({
    tenant_id: input.tenantId,
    subject: input.subject.trim().slice(0, 120),
    body: input.body.trim().slice(0, 2000),
    status: "open",
    priority: "normal",
    source: input.source ?? "app",
  });

  return error ? { ok: false, error: "open_failed" } : { ok: true };
}

export async function loadAnnouncements(): Promise<Announcement[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("announcement_list", { p: {} });
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    body: row.body as string,
    level: (row.level as Announcement["level"]) ?? "info",
    publishedAt: row.published_at as string,
    expiresAt: (row.expires_at as string | null) ?? null,
  }));
}

export async function saveAnnouncement(input: {
  id?: string | null;
  title: string;
  body: string;
  level: "info" | "warning" | "maintenance";
  expiresAt?: string | null;
  isActive?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("announcement_save", {
    p: {
      id: input.id ?? "",
      title: input.title.trim().slice(0, 120),
      body: input.body.trim().slice(0, 1000),
      level: input.level,
      expires_at: input.expiresAt ?? "",
      is_active: input.isActive ?? true,
    },
  });

  return error ? { ok: false, error: "save_failed" } : { ok: true };
}

export async function loadGrowthMetrics(): Promise<GrowthMetrics> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("platform_metrics", {});

  if (error || !data) {
    return {
      tenantsTotal: 0,
      tenantsNew30d: 0,
      tenantsActive7d: 0,
      tenantsNoOrders7d: 0,
      orders30d: 0,
      staffTotal: 0,
      openTickets: 0,
      waitingTickets: 0,
      trialsEnding7d: 0,
    };
  }

  const row = data as Record<string, unknown>;
  return {
    tenantsTotal: Number(row.tenants_total ?? 0),
    tenantsNew30d: Number(row.tenants_new_30d ?? 0),
    tenantsActive7d: Number(row.tenants_active_7d ?? 0),
    tenantsNoOrders7d: Number(row.tenants_no_orders_7d ?? 0),
    orders30d: Number(row.orders_30d ?? 0),
    staffTotal: Number(row.staff_total ?? 0),
    openTickets: Number(row.open_tickets ?? 0),
    waitingTickets: Number(row.waiting_tickets ?? 0),
    trialsEnding7d: Number(row.trials_ending_7d ?? 0),
  };
}

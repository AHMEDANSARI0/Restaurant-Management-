import { createAdminClient } from "@/lib/supabase/admin";
import { loadTenantPlan, type TenantPlan } from "@/lib/billing/plan";

/**
 * Phase 47.1 — platform (SaaS owner) ka data layer.
 * Har function service-role se chalta hai; access ka faisla page/layout karta hai
 * (`requirePlatformAdmin`).
 */

export type PlatformTenantRow = {
  id: string;
  slug: string;
  name: string;
  status: string;
  isDemo: boolean;
  createdAt: string;
  plan: TenantPlan;
};

export async function loadPlatformTenants(): Promise<PlatformTenantRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tenants")
    .select("id, slug, name, status, is_demo, created_at")
    .order("created_at", { ascending: false });

  const rows = data ?? [];
  const plans = await Promise.all(rows.map((row) => loadTenantPlan(row.id as string)));

  return rows.map((row, index) => ({
    id: row.id as string,
    slug: row.slug as string,
    name: row.name as string,
    status: row.status as string,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at as string,
    plan: plans[index],
  }));
}

export async function loadPlatformTenant(tenantId: string): Promise<PlatformTenantRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tenants")
    .select("id, slug, name, status, is_demo, created_at")
    .eq("id", tenantId)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id as string,
    slug: data.slug as string,
    name: data.name as string,
    status: data.status as string,
    isDemo: Boolean(data.is_demo),
    createdAt: data.created_at as string,
    plan: await loadTenantPlan(data.id as string),
  };
}

export type PlatformMetrics = {
  tenants: number;
  active: number;
  trial: number;
  pastDue: number;
  suspended: number;
  noSubscription: number;
  mrrMinor: number;
  readOnly: number;
};

/** MRR = active plans ki monthly qeemat ka jama; trial/past_due alag gine jate hain. */
export function metricsFrom(rows: PlatformTenantRow[]): PlatformMetrics {
  const metrics: PlatformMetrics = {
    tenants: rows.length,
    active: 0,
    trial: 0,
    pastDue: 0,
    suspended: 0,
    noSubscription: 0,
    mrrMinor: 0,
    readOnly: 0,
  };

  for (const row of rows) {
    const status = row.plan.status;
    if (!row.plan.hasSubscription) metrics.noSubscription += 1;
    else if (status === "active") {
      metrics.active += 1;
      metrics.mrrMinor += row.plan.priceMinor;
    } else if (status === "trial") metrics.trial += 1;
    else if (status === "past_due") metrics.pastDue += 1;
    else metrics.suspended += 1;

    if (row.plan.readOnly) metrics.readOnly += 1;
  }

  return metrics;
}

export async function loadPlatformTenantsAndMetrics(): Promise<{
  rows: PlatformTenantRow[];
  metrics: PlatformMetrics;
}> {
  const rows = await loadPlatformTenants();
  return { rows, metrics: metricsFrom(rows) };
}

export type TicketRow = {
  id: string;
  tenantId: string;
  subject: string;
  body: string | null;
  status: string;
  priority: string;
  source: string;
  createdAt: string;
};

export async function loadTickets(status: "open" | "waiting" | "closed" | "all" = "open"): Promise<TicketRow[]> {
  const admin = createAdminClient();
  let query = admin
    .from("support_tickets")
    .select("id, tenant_id, subject, body, status, priority, source, created_at")
    .order("created_at", { ascending: false })
    .limit(100);

  if (status !== "all") query = query.eq("status", status);

  const { data } = await query;

  return (data ?? []).map((row) => ({
    id: row.id as string,
    tenantId: row.tenant_id as string,
    subject: row.subject as string,
    body: (row.body as string | null) ?? null,
    status: row.status as string,
    priority: row.priority as string,
    source: row.source as string,
    createdAt: row.created_at as string,
  }));
}

export async function setTicketStatus(ticketId: string, status: "open" | "waiting" | "closed"): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("support_tickets")
    .update({ status, resolved_at: status === "closed" ? new Date().toISOString() : null })
    .eq("id", ticketId);

  return !error;
}

/** Kisi bhi tenant ka plan badalna — `plan_assign` RPC (limits + grace khud set hote hain). */
export async function setTenantPlan(input: {
  tenantId: string;
  planCode: string;
  status: "trial" | "active" | "past_due" | "suspended" | "cancelled";
  note?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("plan_assign", {
    p: {
      tenant_id: input.tenantId,
      plan_code: input.planCode,
      status: input.status,
      note: input.note ?? "",
    },
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

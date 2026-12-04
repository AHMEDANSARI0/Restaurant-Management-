import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isRunStatus, type RunStatus } from "@/lib/delivery/runs";

/**
 * Phase 37 — delivery ka data (board, rider page, assign).
 *
 * Sab kuch service client se, magar har query `tenant_id` + `branch_id` par
 * bandhi hui hai — doosre tenant ka order kabhi nahi uthta.
 */

export type DeliveryRow = {
  runId: string | null;
  orderId: string;
  orderNumber: number;
  status: RunStatus | null;
  riderId: string | null;
  riderName: string | null;
  token: string | null;
  etaMinutes: number | null;
  assignedAt: string | null;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  landmark: string | null;
  totalMinor: number;
  createdAt: string;
  orderStatus: string;
};

export type RiderOption = { id: string; name: string };

const OPEN_ORDER_STATUSES = ["open", "sent_to_kitchen", "ready", "served"];

/** Aaj ke delivery orders + unke runs. */
export async function loadDeliveryBoard(
  tenantId: string,
  branchId: string,
  businessDate: string,
): Promise<DeliveryRow[]> {
  const admin = createAdminClient();

  const { data: orders } = await admin
    .from("orders")
    .select(
      "id, order_number, status, created_at, table_label, customer_name, customer_phone, delivery_address, delivery_landmark, total_minor",
    )
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("order_type", "delivery")
    .eq("business_date", businessDate)
    .order("created_at", { ascending: false });

  const orderIds = (orders ?? []).map((row) => row.id as string);
  if (orderIds.length === 0) return [];

  const { data: runs } = await admin
    .from("delivery_runs")
    .select("id, order_id, status, rider_profile_id, token, eta_minutes, assigned_at")
    .eq("tenant_id", tenantId)
    .in("order_id", orderIds);

  const riderIds = [
    ...new Set((runs ?? []).map((row) => row.rider_profile_id as string | null).filter(Boolean)),
  ] as string[];

  const names: Record<string, string> = {};
  if (riderIds.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name")
      .eq("tenant_id", tenantId)
      .in("id", riderIds);
    for (const profile of profiles ?? []) {
      names[profile.id as string] = (profile.full_name as string) ?? (profile.id as string).slice(0, 8);
    }
  }

  const runByOrder = new Map<string, Record<string, unknown>>();
  for (const run of runs ?? []) runByOrder.set(run.order_id as string, run);

  return (orders ?? []).map((order) => {
    const run = runByOrder.get(order.id as string);
    const riderId = (run?.rider_profile_id as string | null) ?? null;

    return {
      runId: (run?.id as string | undefined) ?? null,
      orderId: order.id as string,
      orderNumber: Number(order.order_number),
      status: isRunStatus(run?.status) ? run.status : null,
      riderId,
      riderName: riderId ? (names[riderId] ?? null) : null,
      token: (run?.token as string | undefined) ?? null,
      etaMinutes: run?.eta_minutes ? Number(run.eta_minutes) : null,
      assignedAt: (run?.assigned_at as string | undefined) ?? null,
      customerName: (order.customer_name as string | null) ?? null,
      customerPhone: (order.customer_phone as string | null) ?? null,
      address: (order.delivery_address as string | null) ?? null,
      landmark: (order.delivery_landmark as string | null) ?? null,
      totalMinor: Number(order.total_minor ?? 0),
      createdAt: String(order.created_at),
      orderStatus: String(order.status),
    };
  });
}

/** Jo log rider hain. */
export async function listRiders(tenantId: string, branchId: string): Promise<RiderOption[]> {
  const admin = createAdminClient();

  const { data } = await admin
    .from("profiles")
    .select("id, full_name, role, branch_id, is_active")
    .eq("tenant_id", tenantId)
    .eq("role", "rider")
    .eq("is_active", true)
    .order("full_name");

  return (data ?? [])
    .filter((row) => !row.branch_id || row.branch_id === branchId)
    .map((row) => ({ id: row.id as string, name: (row.full_name as string) ?? "Rider" }));
}

export type AssignResult = { ok: true; token: string } | { ok: false; error: string };

/** Rider assign (ya dobara assign) — token pehli dafa banta hai, phir wahi rehta hai. */
export async function assignRider(input: {
  tenantId: string;
  branchId: string;
  orderId: string;
  riderId: string;
  etaMinutes?: number | null;
}): Promise<AssignResult> {
  const admin = createAdminClient();

  const { data: existing } = await admin
    .from("delivery_runs")
    .select("id, token, status")
    .eq("tenant_id", input.tenantId)
    .eq("order_id", input.orderId)
    .maybeSingle();

  const token = (existing?.token as string | undefined) ?? randomBytes(16).toString("hex");

  if (existing?.id) {
    if (existing.status === "delivered" || existing.status === "failed") {
      return { ok: false, error: "run_closed" };
    }

    const { error } = await admin
      .from("delivery_runs")
      .update({
        rider_profile_id: input.riderId,
        eta_minutes: input.etaMinutes ?? null,
        assigned_at: new Date().toISOString(),
        status: "assigned",
      })
      .eq("tenant_id", input.tenantId)
      .eq("id", existing.id as string);

    return error ? { ok: false, error: error.message } : { ok: true, token };
  }

  const { error } = await admin.from("delivery_runs").insert({
    tenant_id: input.tenantId,
    branch_id: input.branchId,
    order_id: input.orderId,
    rider_profile_id: input.riderId,
    eta_minutes: input.etaMinutes ?? null,
    token,
    status: "assigned",
  });

  return error ? { ok: false, error: error.message } : { ok: true, token };
}

export type RiderRun = {
  orderNumber: number;
  status: RunStatus;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  landmark: string | null;
  totalMinor: number;
  etaMinutes: number | null;
  assignedAt: string;
  note: string | null;
  restaurantName: string;
};

/** Rider page — token se (login nahi). */
export async function loadRunByToken(token: string): Promise<RiderRun | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;

  const admin = createAdminClient();
  const { data: run } = await admin
    .from("delivery_runs")
    .select("order_id, tenant_id, status, eta_minutes, assigned_at, note")
    .eq("token", token)
    .maybeSingle();

  if (!run) return null;

  const [{ data: order }, { data: tenant }] = await Promise.all([
    admin
      .from("orders")
      .select("order_number, customer_name, customer_phone, delivery_address, delivery_landmark, total_minor")
      .eq("tenant_id", run.tenant_id as string)
      .eq("id", run.order_id as string)
      .maybeSingle(),
    admin.from("tenants").select("name").eq("id", run.tenant_id as string).maybeSingle(),
  ]);

  if (!order) return null;

  return {
    orderNumber: Number(order.order_number),
    status: isRunStatus(run.status) ? run.status : "assigned",
    customerName: (order.customer_name as string | null) ?? null,
    customerPhone: (order.customer_phone as string | null) ?? null,
    address: (order.delivery_address as string | null) ?? null,
    landmark: (order.delivery_landmark as string | null) ?? null,
    totalMinor: Number(order.total_minor ?? 0),
    etaMinutes: run.eta_minutes ? Number(run.eta_minutes) : null,
    assignedAt: String(run.assigned_at),
    note: (run.note as string | null) ?? null,
    restaurantName: (tenant?.name as string | undefined) ?? "Restaurant",
  };
}

/** Rider ka button — RPC se (qawaid database mein hain, UI mein nahi). */
export async function setRunStatus(
  token: string,
  status: RunStatus,
  note?: string | null,
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("delivery_set_status", {
    p_token: token,
    p_status: status,
    p_note: note ?? null,
  });

  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, status: String((row as { status?: string } | null)?.status ?? status) };
}

/** Admin board par "kitne khule hain" (dashboard card ke liye). */
export function countOpen(rows: DeliveryRow[]): number {
  return rows.filter((row) => row.status === null || (row.status !== "delivered" && row.status !== "failed"))
    .length;
}

export { OPEN_ORDER_STATUSES };

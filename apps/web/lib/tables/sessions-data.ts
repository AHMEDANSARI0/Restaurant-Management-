import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSessionUsable, type ServiceKind, type SessionLike } from "@/lib/tables/sessions";

export type OpenSession = SessionLike & {
  id: string;
  tableId: string;
  tableCode: string;
  guests: number;
  openedAt: string;
  guestLabels: string[];
};

export type ServiceRequestRow = {
  id: string;
  tableId: string;
  tableCode: string;
  kind: ServiceKind;
  note: string | null;
  createdAt: string;
};

function hashDevice(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export function deviceHashFrom(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return hashDevice(raw);
}

export async function loadOpenSession(
  tenantId: string,
  tableId: string,
): Promise<OpenSession | null> {
  const admin = createAdminClient();

  const { data: session } = await admin
    .from("table_sessions")
    .select("id, table_id, status, guest_count, opened_at, expires_at")
    .eq("tenant_id", tenantId)
    .eq("table_id", tableId)
    .eq("status", "open")
    .maybeSingle();

  if (!session) return null;

  const [{ data: table }, { data: guests }] = await Promise.all([
    admin.from("dining_tables").select("code, name").eq("tenant_id", tenantId).eq("id", tableId).maybeSingle(),
    admin
      .from("guest_sessions")
      .select("label")
      .eq("tenant_id", tenantId)
      .eq("table_session_id", session.id as string)
      .is("revoked_at", null)
      .order("created_at"),
  ]);

  return {
    id: session.id as string,
    tableId,
    tableCode: (table?.code as string | undefined) ?? "",
    status: String(session.status),
    guests: Number(session.guest_count ?? 1),
    openedAt: String(session.opened_at),
    expiresAt: String(session.expires_at),
    guestLabels: (guests ?? []).map((row) => String(row.label)),
  };
}

export async function openSession(input: {
  tenantId: string;
  branchId: string;
  tableId: string;
  guestCount: number;
  idleMinutes: number;
  profileId: string | null;
}): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_session_open", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      table_id: input.tableId,
      guest_count: input.guestCount,
      idle_minutes: input.idleMinutes,
      opened_by: input.profileId,
    },
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true, sessionId: String(data) };
}

export async function closeSession(input: {
  tenantId: string;
  tableId: string;
  reason: "paid" | "staff" | "idle" | "merged";
}): Promise<{ ok: boolean; closed: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_session_close", {
    p: { tenant_id: input.tenantId, table_id: input.tableId, reason: input.reason },
  });

  if (error) return { ok: false, closed: 0 };
  return { ok: true, closed: Number(data ?? 0) };
}

export async function sweepSessions(tenantId: string): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("table_session_sweep", { p: { tenant_id: tenantId } });
  return Number(data ?? 0);
}

export async function joinGuest(input: {
  tableSessionId: string;
  deviceRaw: string | null;
}): Promise<{ ok: true; token: string; label: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("guest_session_join", {
    p: { table_session_id: input.tableSessionId, device_hash: deviceHashFrom(input.deviceRaw) },
  });

  if (error) {
    const message = error.message.includes("expired")
      ? "session_expired"
      : error.message.includes("closed")
        ? "session_closed"
        : "join_failed";
    return { ok: false, error: message };
  }

  const row = data as { token?: string; label?: string };
  if (!row?.token) return { ok: false, error: "join_failed" };
  return { ok: true, token: row.token, label: String(row.label ?? "Guest") };
}

export type GuestSessionInfo = {
  guestSessionId: string;
  label: string;
  tenantId: string;
  branchId: string;
  tableId: string;
  tableSessionId: string;
  usable: boolean;
};

export async function checkGuestToken(token: string): Promise<GuestSessionInfo | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;

  const admin = createAdminClient();
  const { data } = await admin.rpc("guest_session_check", { p_token: token });
  const row = data as Record<string, unknown> | null;
  if (!row || typeof row !== "object") return null;

  return {
    guestSessionId: String(row.guest_session_id),
    label: String(row.label ?? "Guest"),
    tenantId: String(row.tenant_id),
    branchId: String(row.branch_id),
    tableId: String(row.table_id),
    tableSessionId: String(row.table_session_id),
    usable: Boolean(row.session_open),
  };
}

export async function createServiceRequest(input: {
  tenantId: string;
  tableId: string;
  sessionId: string | null;
  guestSessionId: string | null;
  kind: ServiceKind;
  note?: string | null;
}): Promise<{ ok: boolean; duplicate: boolean }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("service_request_create", {
    p: {
      tenant_id: input.tenantId,
      table_id: input.tableId,
      table_session_id: input.sessionId,
      guest_session_id: input.guestSessionId,
      kind: input.kind,
      note: input.note ?? null,
    },
  });

  if (error) return { ok: false, duplicate: false };
  return { ok: true, duplicate: data === null };
}

export async function loadServiceRequests(
  tenantId: string,
  branchId: string,
): Promise<ServiceRequestRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("service_requests")
    .select("id, table_id, kind, note, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("status", "open")
    .order("created_at");

  if (!data || data.length === 0) return [];

  const { data: tables } = await admin
    .from("dining_tables")
    .select("id, code, name")
    .eq("tenant_id", tenantId)
    .in("id", data.map((row) => row.table_id as string));

  const codes = new Map<string, string>();
  for (const table of tables ?? []) {
    codes.set(table.id as string, String(table.code ?? ""));
  }

  return data.map((row) => ({
    id: row.id as string,
    tableId: row.table_id as string,
    tableCode: codes.get(row.table_id as string) ?? "—",
    kind: row.kind as ServiceKind,
    note: (row.note as string | null) ?? null,
    createdAt: String(row.created_at),
  }));
}

export async function resolveServiceRequest(
  tenantId: string,
  id: string,
  profileId: string | null,
): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("service_request_resolve", {
    p: { tenant_id: tenantId, id, resolved_by: profileId },
  });
  return !error && Boolean(data);
}

export type PendingConfirmation = {
  orderId: string;
  orderNumber: number;
  tableCode: string;
  totalMinor: number;
  createdAt: string;
};

export async function loadPendingConfirmations(
  tenantId: string,
  branchId: string,
): Promise<PendingConfirmation[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("orders")
    .select("id, order_number, table_label, total_minor, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("needs_confirmation", true)
    .neq("status", "voided")
    .order("created_at");

  return (data ?? []).map((row) => ({
    orderId: row.id as string,
    orderNumber: Number(row.order_number),
    tableCode: String(row.table_label ?? "—"),
    totalMinor: Number(row.total_minor ?? 0),
    createdAt: String(row.created_at),
  }));
}

export async function confirmOrder(
  tenantId: string,
  orderId: string,
  approve: boolean,
): Promise<boolean> {
  const admin = createAdminClient();

  const { error } = await admin
    .from("orders")
    .update(
      approve
        ? { needs_confirmation: false, status: "sent_to_kitchen" }
        : { needs_confirmation: false, status: "voided" },
    )
    .eq("tenant_id", tenantId)
    .eq("id", orderId)
    .eq("needs_confirmation", true);

  return !error;
}

export function newGuestDeviceId(): string {
  return randomBytes(12).toString("hex");
}

export { isSessionUsable };

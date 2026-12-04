import { createAdminClient } from "@/lib/supabase/admin";
import type { ReservationSource, ReservationStatus, WaitlistStatus } from "@/lib/tables/reservations";

export type ReservationRow = {
  id: string;
  customerName: string;
  customerPhone: string | null;
  partySize: number;
  reservedFor: string;
  durationMinutes: number;
  tableId: string | null;
  tableCode: string | null;
  status: ReservationStatus;
  source: ReservationSource;
  note: string | null;
  token: string;
  createdAt: string;
};

export type WaitlistRow = {
  id: string;
  customerName: string;
  customerPhone: string | null;
  partySize: number;
  status: WaitlistStatus;
  quotedMinutes: number | null;
  note: string | null;
  token: string;
  createdAt: string;
  calledAt: string | null;
};

export async function loadReservations(
  tenantId: string,
  branchId: string,
  dateISO: string,
): Promise<ReservationRow[]> {
  const admin = createAdminClient();
  const from = `${dateISO}T00:00:00+05:00`;
  const to = `${dateISO}T23:59:59+05:00`;

  const { data } = await admin
    .from("reservations")
    .select(
      "id, customer_name, customer_phone, party_size, reserved_for, duration_minutes, table_id, status, source, note, token, created_at",
    )
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .gte("reserved_for", from)
    .lte("reserved_for", to)
    .order("reserved_for");

  if (!data || data.length === 0) return [];

  const tableIds = [...new Set(data.map((row) => row.table_id as string | null).filter(Boolean))] as string[];
  const codes = new Map<string, string>();

  if (tableIds.length > 0) {
    const { data: tables } = await admin
      .from("dining_tables")
      .select("id, code")
      .eq("tenant_id", tenantId)
      .in("id", tableIds);

    for (const table of tables ?? []) codes.set(table.id as string, String(table.code));
  }

  return data.map((row) => ({
    id: row.id as string,
    customerName: row.customer_name as string,
    customerPhone: (row.customer_phone as string | null) ?? null,
    partySize: Number(row.party_size),
    reservedFor: String(row.reserved_for),
    durationMinutes: Number(row.duration_minutes),
    tableId: (row.table_id as string | null) ?? null,
    tableCode: row.table_id ? (codes.get(row.table_id as string) ?? null) : null,
    status: row.status as ReservationStatus,
    source: row.source as ReservationSource,
    note: (row.note as string | null) ?? null,
    token: row.token as string,
    createdAt: String(row.created_at),
  }));
}

export async function createReservation(input: {
  tenantId: string;
  branchId: string;
  customerName: string;
  customerPhone: string | null;
  partySize: number;
  reservedFor: string;
  durationMinutes: number;
  tableId: string | null;
  source: ReservationSource;
  note: string | null;
}): Promise<{ ok: true; id: string; token: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("reservation_create", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      customer_name: input.customerName,
      customer_phone: input.customerPhone,
      party_size: input.partySize,
      reserved_for: input.reservedFor,
      duration_minutes: input.durationMinutes,
      table_id: input.tableId,
      source: input.source,
      note: input.note,
    },
  });

  if (error) {
    return { ok: false, error: error.message.includes("already booked") ? "table_taken" : "create_failed" };
  }

  const row = data as { id?: string; token?: string };
  return { ok: true, id: String(row.id), token: String(row.token) };
}

export async function setReservationStatus(input: {
  tenantId: string;
  id: string;
  status: ReservationStatus;
  tableId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("reservation_set_status", {
    p: {
      tenant_id: input.tenantId,
      id: input.id,
      status: input.status,
      table_id: input.tableId ?? null,
    },
  });

  if (error) {
    return { ok: false, error: error.message.includes("already booked") ? "table_taken" : "status_failed" };
  }
  return { ok: true };
}

export async function loadWaitlist(tenantId: string, branchId: string): Promise<WaitlistRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("waitlist_entries")
    .select(
      "id, customer_name, customer_phone, party_size, status, quoted_minutes, note, token, created_at, called_at",
    )
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .in("status", ["waiting", "called"])
    .order("created_at");

  return (data ?? []).map((row) => ({
    id: row.id as string,
    customerName: row.customer_name as string,
    customerPhone: (row.customer_phone as string | null) ?? null,
    partySize: Number(row.party_size),
    status: row.status as WaitlistStatus,
    quotedMinutes: row.quoted_minutes === null ? null : Number(row.quoted_minutes),
    note: (row.note as string | null) ?? null,
    token: row.token as string,
    createdAt: String(row.created_at),
    calledAt: (row.called_at as string | null) ?? null,
  }));
}

export async function addWaitlistEntry(input: {
  tenantId: string;
  branchId: string;
  customerName: string;
  customerPhone: string | null;
  partySize: number;
  quotedMinutes: number | null;
  note: string | null;
}): Promise<{ ok: boolean }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("waitlist_add", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      customer_name: input.customerName,
      customer_phone: input.customerPhone,
      party_size: input.partySize,
      quoted_minutes: input.quotedMinutes,
      note: input.note,
    },
  });

  return { ok: !error };
}

export async function setWaitlistStatus(input: {
  tenantId: string;
  id: string;
  status: WaitlistStatus;
  quotedMinutes?: number | null;
}): Promise<{ ok: boolean }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("waitlist_set_status", {
    p: {
      tenant_id: input.tenantId,
      id: input.id,
      status: input.status,
      quoted_minutes: input.quotedMinutes ?? null,
    },
  });

  return { ok: !error };
}

export type PublicReservation = {
  customerName: string;
  partySize: number;
  reservedFor: string;
  status: ReservationStatus;
  tableCode: string | null;
  restaurant: string;
};

export async function loadReservationByToken(token: string): Promise<PublicReservation | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;

  const admin = createAdminClient();
  const { data } = await admin.rpc("reservation_by_token", { p_token: token });
  const row = data as Record<string, unknown> | null;
  if (!row || typeof row !== "object") return null;

  return {
    customerName: String(row.customer_name ?? ""),
    partySize: Number(row.party_size ?? 1),
    reservedFor: String(row.reserved_for),
    status: row.status as ReservationStatus,
    tableCode: (row.table_code as string | null) ?? null,
    restaurant: String(row.restaurant ?? "Restaurant"),
  };
}

export async function cancelReservationByToken(token: string): Promise<boolean> {
  if (!/^[0-9a-f]{32}$/.test(token)) return false;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("reservation_cancel_by_token", { p_token: token });
  return !error && Boolean(data);
}

export async function countFreeTables(tenantId: string, branchId: string): Promise<number> {
  const admin = createAdminClient();

  const [{ data: tables }, { data: openSessions }] = await Promise.all([
    admin
      .from("dining_tables")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("branch_id", branchId)
      .eq("is_active", true),
    admin
      .from("table_sessions")
      .select("table_id")
      .eq("tenant_id", tenantId)
      .eq("branch_id", branchId)
      .eq("status", "open"),
  ]);

  const busy = new Set((openSessions ?? []).map((row) => row.table_id as string));
  return (tables ?? []).filter((table) => !busy.has(table.id as string)).length;
}

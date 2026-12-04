import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import {
  buildTableBoard,
  isValidTableCode,
  normalizeTableCode,
  type DiningTable,
  type TableBoard,
  type TableOrder,
} from "@/lib/tables/board";

/**
 * Phase 22 — tables ka DB hissa.
 *
 * Table kabhi delete nahi hoti: `is_active = false` (archive). Purane orders
 * usi table se jurre rehte hain, is liye history kabhi tooti nahi.
 */

type TableRow = {
  id: string;
  code: string;
  name: string | null;
  seats: number;
  zone: string | null;
  qr_token: string;
  sort_order: number;
  is_active: boolean;
  waiter_id: string | null;
};

type OrderRow = {
  id: string;
  order_number: number;
  status: TableOrder["status"];
  table_id: string | null;
  total_minor: number;
  created_at: string;
};

const TABLE_COLUMNS = "id, code, name, seats, zone, qr_token, sort_order, is_active, waiter_id";

function toTable(row: TableRow): DiningTable {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    seats: Number(row.seats ?? 4),
    zone: row.zone,
    sortOrder: Number(row.sort_order ?? 0),
    isActive: Boolean(row.is_active),
    qrToken: row.qr_token,
    waiterId: row.waiter_id ?? null,
    waiterName: null,
  };
}

/** Phase 23 — waiter ids ke naam ek hi query mein. */
async function loadWaiterNames(
  tenantId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return names;

  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, full_name")
    .eq("tenant_id", tenantId)
    .in("id", unique);

  for (const row of (data ?? []) as { id: string; full_name: string }[]) {
    names.set(row.id, row.full_name);
  }
  return names;
}

/** Branch ki tables (default: sirf active). */
export async function loadTables(
  tenantId: string,
  branchId: string,
  options: { includeInactive?: boolean } = {},
): Promise<DiningTable[]> {
  const admin = createAdminClient();
  let query = admin
    .from("dining_tables")
    .select(TABLE_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .order("sort_order", { ascending: true })
    .order("code", { ascending: true });

  if (!options.includeInactive) query = query.eq("is_active", true);

  const { data, error } = await query;
  if (error) {
    logError("tables.list_failed", { error: error.message });
    return [];
  }

  const tables = ((data ?? []) as TableRow[]).map(toTable);
  const names = await loadWaiterNames(
    tenantId,
    tables.map((table) => table.waiterId).filter((id): id is string => Boolean(id)),
  );

  return tables.map((table) => ({
    ...table,
    waiterName: table.waiterId ? (names.get(table.waiterId) ?? null) : null,
  }));
}

/**
 * Tables + un par pare hue orders ka hisaab (kaunsi khali, kis par kitna baqi).
 */
export async function loadTableBoard(
  tenantId: string,
  branchId: string,
  options: { includeInactive?: boolean } = {},
): Promise<TableBoard> {
  const admin = createAdminClient();
  const tables = await loadTables(tenantId, branchId, options);

  if (tables.length === 0) return buildTableBoard(tables, []);

  const { data: orderRows, error: orderError } = await admin
    .from("orders")
    .select("id, order_number, status, table_id, total_minor, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .not("table_id", "is", null)
    .in("status", ["open", "sent_to_kitchen", "ready", "served"])
    .order("created_at", { ascending: true })
    .limit(500);

  if (orderError) {
    logError("tables.orders_failed", { error: orderError.message });
    return buildTableBoard(tables, []);
  }

  const rows = (orderRows ?? []) as OrderRow[];
  const dueById = new Map<string, number>();

  if (rows.length > 0) {
    const { data: statusRows } = await admin
      .from("order_payment_status")
      .select("order_id, due_minor")
      .in(
        "order_id",
        rows.map((row) => row.id),
      );

    for (const row of (statusRows ?? []) as { order_id: string; due_minor: number }[]) {
      dueById.set(row.order_id, Number(row.due_minor ?? 0));
    }
  }

  const orders: TableOrder[] = rows
    .filter((row): row is OrderRow & { table_id: string } => Boolean(row.table_id))
    .map((row) => ({
      tableId: row.table_id,
      orderId: row.id,
      orderNumber: Number(row.order_number),
      status: row.status,
      totalMinor: Number(row.total_minor ?? 0),
      // Payment status na mile to poora bill baqi — table ghalti se khali na dikhe
      dueMinor: dueById.get(row.id) ?? Number(row.total_minor ?? 0),
      createdAt: row.created_at,
    }));

  return buildTableBoard(tables, orders, { includeInactive: options.includeInactive });
}

/** Ek active table (QR token se) — public menu isi se table pehchanta hai. */
export async function loadTableByQrToken(token: string): Promise<{
  id: string;
  tenantId: string;
  branchId: string;
  code: string;
  name: string | null;
  seats: number;
} | null> {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(clean)) return null;

  const admin = createAdminClient();
  const { data } = await admin
    .from("dining_tables")
    .select("id, tenant_id, branch_id, code, name, seats, is_active")
    .eq("qr_token", clean)
    .maybeSingle();

  if (!data || !data.is_active) return null;

  return {
    id: data.id as string,
    tenantId: data.tenant_id as string,
    branchId: data.branch_id as string,
    code: data.code as string,
    name: (data.name as string | null) ?? null,
    seats: Number(data.seats ?? 4),
  };
}

/** API ke liye: table isi tenant/branch ki ho aur active ho. */
export async function findActiveTable(
  tenantId: string,
  branchId: string,
  tableId: string,
): Promise<{ id: string; code: string; name: string | null } | null> {
  if (!/^[0-9a-fA-F-]{36}$/.test(tableId)) return null;

  const admin = createAdminClient();
  const { data } = await admin
    .from("dining_tables")
    .select("id, code, name, is_active")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("id", tableId)
    .maybeSingle();

  if (!data || !data.is_active) return null;
  return { id: data.id as string, code: data.code as string, name: (data.name as string | null) ?? null };
}

export type TableMutationResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * Nayi table. Agar isi code ki table archive ho chuki hai to usay dobara
 * chalu kar dete hain (code unique hai, dobara insert nahi ho sakta).
 */
export async function createTable(input: {
  tenantId: string;
  branchId: string;
  code: string;
  name?: string | null;
  seats?: number;
  zone?: string | null;
}): Promise<TableMutationResult> {
  const code = normalizeTableCode(input.code);
  if (!isValidTableCode(code)) return { ok: false, error: "invalid-code" };

  const admin = createAdminClient();

  const { data: existing } = await admin
    .from("dining_tables")
    .select("id, is_active")
    .eq("tenant_id", input.tenantId)
    .eq("branch_id", input.branchId)
    .eq("code", code)
    .maybeSingle();

  if (existing && existing.is_active) return { ok: false, error: "code-taken" };

  if (existing) {
    const { error } = await admin
      .from("dining_tables")
      .update({
        is_active: true,
        name: input.name?.trim() || null,
        seats: input.seats ?? 4,
        zone: input.zone?.trim() || null,
      })
      .eq("tenant_id", input.tenantId)
      .eq("id", existing.id);

    if (error) {
      logError("tables.revive_failed", { error: error.message });
      return { ok: false, error: "save-failed" };
    }
    return { ok: true, id: existing.id as string };
  }

  const { data: last } = await admin
    .from("dining_tables")
    .select("sort_order")
    .eq("tenant_id", input.tenantId)
    .eq("branch_id", input.branchId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await admin
    .from("dining_tables")
    .insert({
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      code,
      name: input.name?.trim() || null,
      seats: input.seats ?? 4,
      zone: input.zone?.trim() || null,
      sort_order: Number(last?.sort_order ?? 0) + 1,
      qr_token: randomUUID().replace(/-/g, ""),
    })
    .select("id")
    .single();

  if (error || !data) {
    logError("tables.create_failed", { error: error?.message });
    return { ok: false, error: "save-failed" };
  }

  return { ok: true, id: data.id as string };
}

export async function updateTable(input: {
  tenantId: string;
  tableId: string;
  name?: string | null;
  seats?: number;
  zone?: string | null;
  sortOrder?: number;
}): Promise<TableMutationResult> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("dining_tables")
    .update({
      name: input.name?.trim() || null,
      seats: input.seats ?? 4,
      zone: input.zone?.trim() || null,
      ...(input.sortOrder === undefined ? {} : { sort_order: input.sortOrder }),
    })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.tableId);

  if (error) {
    logError("tables.update_failed", { error: error.message });
    return { ok: false, error: "save-failed" };
  }
  return { ok: true, id: input.tableId };
}

export async function setTableActive(input: {
  tenantId: string;
  tableId: string;
  active: boolean;
}): Promise<TableMutationResult> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("dining_tables")
    .update({ is_active: input.active })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.tableId);

  if (error) {
    logError("tables.active_failed", { error: error.message });
    return { ok: false, error: "save-failed" };
  }
  return { ok: true, id: input.tableId };
}

/** QR chori ho gaya ho to naya token — purana QR foran band. */
export async function rotateTableToken(input: {
  tenantId: string;
  tableId: string;
}): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const token = randomUUID().replace(/-/g, "");
  const admin = createAdminClient();
  const { error } = await admin
    .from("dining_tables")
    .update({ qr_token: token })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.tableId);

  if (error) {
    logError("tables.rotate_failed", { error: error.message });
    return { ok: false, error: "save-failed" };
  }
  return { ok: true, token };
}

/** Public menu link ka base (branch ka public_token). */
export async function loadBranchPublicToken(tenantId: string, branchId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("branches")
    .select("public_token")
    .eq("tenant_id", tenantId)
    .eq("id", branchId)
    .maybeSingle();

  return (data?.public_token as string | undefined) ?? null;
}

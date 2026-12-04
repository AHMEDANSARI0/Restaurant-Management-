import { createAdminClient } from "@/lib/supabase/admin";
import type { RoundRow } from "@/lib/pos/addons";

export type AddonOpen =
  | {
      ok: true;
      parentOrderId: string;
      parentOrderNumber: number;
      round: number;
      sessionId: string;
      openedSession: boolean;
    }
  | { ok: false; error: string };

export type AddonLink = { ok: true; round: number } | { ok: false; error: string };

function codeFrom(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("not settled")) return "not_settled";
  if (text.includes("no previous order")) return "no_previous";
  if (text.includes("table not found")) return "table_not_found";
  if (text.includes("already an add-on")) return "already_addon";
  if (text.includes("same table")) return "wrong_table";
  return "addon_failed";
}

export async function openAddonRound(input: {
  tenantId: string;
  branchId: string;
  tableId: string;
  guestCount?: number;
}): Promise<AddonOpen> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("order_addon_open", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      table_id: input.tableId,
      guest_count: input.guestCount ?? 2,
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };

  const raw = data as {
    parent_order_id: string;
    parent_order_number: number;
    round: number;
    table_session_id: string;
    opened_session: boolean;
  };

  return {
    ok: true,
    parentOrderId: raw.parent_order_id,
    parentOrderNumber: Number(raw.parent_order_number),
    round: Number(raw.round),
    sessionId: raw.table_session_id,
    openedSession: Boolean(raw.opened_session),
  };
}

export async function linkAddonOrder(input: {
  tenantId: string;
  orderId: string;
  parentOrderId: string;
}): Promise<AddonLink> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("order_addon_link", {
    p: {
      tenant_id: input.tenantId,
      order_id: input.orderId,
      parent_order_id: input.parentOrderId,
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };

  const raw = data as { addon_round: number };
  return { ok: true, round: Number(raw.addon_round) };
}

export async function loadTableRounds(
  tenantId: string,
  tableId: string,
  limit = 12,
): Promise<RoundRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_rounds", {
    p_tenant: tenantId,
    p_table: tableId,
    p_limit: limit,
  });

  if (error || !data) return [];

  const rows = data as {
    order_id: string;
    order_number: number;
    status: string;
    total_minor: number;
    addon_of: string | null;
    addon_round: number;
    settled: boolean;
    created_at: string;
  }[];

  return rows.map((row) => ({
    orderId: row.order_id,
    orderNumber: Number(row.order_number),
    status: row.status,
    totalMinor: Number(row.total_minor),
    paidMinor: row.settled ? Number(row.total_minor) : 0,
    addonRound: Number(row.addon_round),
    addonOf: row.addon_of,
    settled: Boolean(row.settled),
    createdAt: row.created_at,
  }));
}

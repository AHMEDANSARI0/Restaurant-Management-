import { createAdminClient } from "@/lib/supabase/admin";
import { verifyTableToken, type TableTokenPayload } from "@/lib/qr/sign";

export type TableContext = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  branchId: string;
  branchName: string;
  branchPublicToken: string;
  onlineOrdering: boolean;
  tableId: string;
  tableCode: string;
  tableName: string | null;
  seats: number;
  sessionId: string | null;
  sessionOpenedAt: string | null;
  staffApproval: boolean;
  maxRoundsPerHour: number;
};

export type TableRound = {
  orderId: string;
  orderNumber: number;
  status: string;
  totalMinor: number;
  paidMinor: number;
  createdAt: string;
  publicToken: string | null;
};

export type TableRounds = {
  rounds: TableRound[];
  roundsLastHour: number;
  roundsLimit: number;
  canOrder: boolean;
};

export type OrderAgainItem = {
  itemId: string;
  name: string;
  quantityMilli: number;
  priceMinor: number;
  refillPolicy: string;
  refillAllowedQtyMilli: number;
  refillDiscountPercent: number | null;
};

/** Token verify -> DB context. Ghalat token par `null` (friendly page). */
export async function loadTableContext(token: string): Promise<TableContext | null> {
  const payload = await verifyTableToken(token);
  if (!payload) return null;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_qr_context", {
    p: { tenant_id: payload.tenantId, branch_id: payload.branchId, table_id: payload.tableId },
  });

  if (error || !data) return null;
  const raw = data as Record<string, unknown>;

  return {
    tenantId: String(raw.tenant_id),
    tenantName: String(raw.tenant_name),
    tenantSlug: String(raw.tenant_slug),
    branchId: String(raw.branch_id),
    branchName: String(raw.branch_name),
    branchPublicToken: String(raw.branch_public_token),
    onlineOrdering: Boolean(raw.online_ordering),
    tableId: String(raw.table_id),
    tableCode: String(raw.table_code),
    tableName: (raw.table_name as string | null) ?? null,
    seats: Number(raw.seats ?? 4),
    sessionId: (raw.session_id as string | null) ?? null,
    sessionOpenedAt: (raw.session_opened_at as string | null) ?? null,
    staffApproval: Boolean(raw.staff_approval),
    maxRoundsPerHour: Number(raw.max_rounds_per_hour ?? 6),
  };
}

export async function loadTableRounds(context: Pick<TableContext, "tenantId" | "tableId">): Promise<TableRounds> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_qr_rounds", {
    p: { tenant_id: context.tenantId, table_id: context.tableId },
  });

  if (error || !data) return { rounds: [], roundsLastHour: 0, roundsLimit: 6, canOrder: true };

  const raw = data as {
    rounds: {
      order_id: string;
      order_number: number;
      status: string;
      total_minor: number;
      paid_minor: number;
      created_at: string;
      public_token: string | null;
    }[];
    rounds_last_hour: number;
    rounds_limit: number;
    can_order: boolean;
  };

  return {
    rounds: (raw.rounds ?? []).map((row) => ({
      orderId: row.order_id,
      orderNumber: Number(row.order_number),
      status: row.status,
      totalMinor: Number(row.total_minor ?? 0),
      paidMinor: Number(row.paid_minor ?? 0),
      createdAt: row.created_at,
      publicToken: row.public_token,
    })),
    roundsLastHour: Number(raw.rounds_last_hour ?? 0),
    roundsLimit: Number(raw.rounds_limit ?? 6),
    canOrder: raw.can_order !== false,
  };
}

export async function loadOrderAgainItems(context: Pick<TableContext, "tenantId" | "tableId">): Promise<OrderAgainItem[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("table_last_order", {
    p: { tenant_id: context.tenantId, table_id: context.tableId },
  });

  if (error || !data) return [];

  const raw = data as {
    items: {
      item_id: string;
      name: string;
      quantity_milli: number;
      price_minor: number;
      refill_policy: string | null;
      refill_allowed_qty_milli: number | null;
      refill_discount_percent: number | null;
    }[];
  };

  return (raw.items ?? []).map((row) => ({
    itemId: row.item_id,
    name: row.name,
    quantityMilli: Number(row.quantity_milli ?? 0),
    priceMinor: Number(row.price_minor ?? 0),
    refillPolicy: row.refill_policy ?? "none",
    refillAllowedQtyMilli: Number(row.refill_allowed_qty_milli ?? 0),
    refillDiscountPercent: row.refill_discount_percent ?? null,
  }));
}

export async function logQrAttempt(input: {
  tenantId: string;
  branchId?: string | null;
  tableId?: string | null;
  outcome: "opened" | "rejected" | "rate_limited";
  reason?: string | null;
  ipHash?: string | null;
}): Promise<void> {
  const admin = createAdminClient();
  await admin.rpc("qr_log_attempt", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId ?? null,
      table_id: input.tableId ?? null,
      outcome: input.outcome,
      reason: input.reason ?? null,
      ip_hash: input.ipHash ?? null,
    },
  });
}

/** Admin/QR screen ke liye: har table ka naya signed link. */
export async function tableLinksForTenant(
  tenantId: string,
  baseUrl: string,
): Promise<{ tableId: string; label: string; url: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("dining_tables")
    .select("id, code, name, branch_id, is_active")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("code");

  const { signTableToken } = await import("@/lib/qr/sign");
  const out: { tableId: string; label: string; url: string }[] = [];

  for (const row of data ?? []) {
    const token = await signTableToken({
      tenantId,
      branchId: String(row.branch_id),
      tableId: String(row.id),
    });
    out.push({
      tableId: String(row.id),
      label: row.name ? `${row.code} · ${row.name}` : String(row.code),
      url: `${baseUrl.replace(/\/+$/, "")}/t/${token}`,
    });
  }

  return out;
}

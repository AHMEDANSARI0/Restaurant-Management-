import { createAdminClient } from "@/lib/supabase/admin";
import { KITCHEN_STATUSES, type OrderStatus } from "@/lib/orders/status";

export type KitchenLine = {
  id: string;
  name: string;
  quantityMilli: number;
  notes: string | null;
  modifiers: string[];
};

export type KitchenTicket = {
  orderId: string;
  orderNumber: number;
  status: OrderStatus;
  orderType: string;
  tableLabel: string | null;
  notes: string | null;
  createdAt: string;
  lines: KitchenLine[];
};

type OrderRow = {
  id: string;
  order_number: number;
  status: OrderStatus;
  order_type: string;
  table_label: string | null;
  notes: string | null;
  created_at: string;
};

type LineRow = {
  id: string;
  order_id: string;
  name: string;
  quantity_milli: number;
  notes: string | null;
};

type ModifierRow = {
  order_item_id: string;
  name: string;
};

export async function loadKitchenTickets(
  tenantId: string,
  branchId: string,
): Promise<KitchenTicket[]> {
  const supabase = createAdminClient();

  const { data: orders, error } = await supabase
    .from("orders")
    .select("id, order_number, status, order_type, table_label, notes, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .in("status", KITCHEN_STATUSES)
    .order("created_at", { ascending: true });

  if (error) throw new Error(`failed to load kitchen tickets: ${error.message}`);
  if (!orders || orders.length === 0) return [];

  const orderIds = orders.map((order) => order.id as string);

  const [{ data: lines }, { data: modifiers }] = await Promise.all([
    supabase
      .from("order_items")
      .select("id, order_id, name, quantity_milli, notes")
      .eq("tenant_id", tenantId)
      .in("order_id", orderIds)
      .order("line_no"),
    supabase
      .from("order_item_modifiers")
      .select("order_item_id, name")
      .eq("tenant_id", tenantId)
      .in("order_item_id", orderIds.length > 0 ? await lineIdsFor(tenantId, orderIds) : []),
  ]);

  const modifiersByLine = new Map<string, string[]>();
  for (const modifier of (modifiers ?? []) as ModifierRow[]) {
    const list = modifiersByLine.get(modifier.order_item_id) ?? [];
    list.push(modifier.name);
    modifiersByLine.set(modifier.order_item_id, list);
  }

  const linesByOrder = new Map<string, KitchenLine[]>();
  for (const line of (lines ?? []) as LineRow[]) {
    const list = linesByOrder.get(line.order_id) ?? [];
    list.push({
      id: line.id,
      name: line.name,
      quantityMilli: Number(line.quantity_milli),
      notes: line.notes,
      modifiers: modifiersByLine.get(line.id) ?? [],
    });
    linesByOrder.set(line.order_id, list);
  }

  return (orders as OrderRow[]).map((order) => ({
    orderId: order.id,
    orderNumber: Number(order.order_number),
    status: order.status,
    orderType: order.order_type,
    tableLabel: order.table_label,
    notes: order.notes,
    createdAt: order.created_at,
    lines: linesByOrder.get(order.id) ?? [],
  }));
}

async function lineIdsFor(tenantId: string, orderIds: string[]): Promise<string[]> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("order_items")
    .select("id")
    .eq("tenant_id", tenantId)
    .in("order_id", orderIds);
  return (data ?? []).map((row) => row.id as string);
}

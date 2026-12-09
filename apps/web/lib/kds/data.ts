import { createAdminClient } from "@/lib/supabase/admin";
import { KITCHEN_STATUSES, type OrderStatus } from "@/lib/orders/status";
import { stationForDish, type Station } from "@/lib/kds/stations";

export type KitchenLine = {
  id: string;
  name: string;
  quantityMilli: number;
  notes: string | null;
  modifiers: string[];
  /** Phase 30 — course timing: 1 foran, 2+ hold jab tak fire na ho. */
  course: number;
  firedAt: string | null;
  /** Phase 53 — kis station ki cheez hai (kitchen, grill, fry, drinks, dessert). */
  station: Station;
  /** Phase 53 — allergens (owner ne menu par set kiye) — KDS par laal badge. */
  allergens: string[];
  /** Phase 56 — line kis round mein kitchen gayi (1 = pehla). */
  sentRound: number;
};

export type KitchenTicket = {
  orderId: string;
  orderNumber: number;
  status: OrderStatus;
  orderType: string;
  tableLabel: string | null;
  notes: string | null;
  createdAt: string;
  /** 48.6 — website order par guest ka chuna hua waqt. */
  requestedFor: string | null;
  /** Phase 53 — rush/priority flag. */
  priority: boolean;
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
  requested_for: string | null;
  kds_priority: boolean | null;
};

type LineRow = {
  id: string;
  order_id: string;
  name: string;
  quantity_milli: number;
  notes: string | null;
  course_no: number | null;
  fired_at: string | null;
  sent_round: number | null;
  menu_item_id: string | null;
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
    .select("id, order_number, status, order_type, table_label, notes, created_at, requested_for, kds_priority")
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
      .select("id, order_id, name, quantity_milli, notes, course_no, fired_at, menu_item_id, sent_round")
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

  const stationByItem = new Map<string, Station>();
  const allergensByItem = new Map<string, string[]>();
  const menuItemIds = [...new Set(((lines ?? []) as LineRow[]).map((line) => line.menu_item_id).filter(Boolean))] as string[];

  if (menuItemIds.length > 0) {
    const [{ data: menuRows }, { data: allergenRows }] = await Promise.all([
      supabase.from("menu_items").select("id, station").eq("tenant_id", tenantId).in("id", menuItemIds),
      supabase
        .from("menu_item_allergens")
        .select("item_id, allergen")
        .eq("tenant_id", tenantId)
        .in("item_id", menuItemIds),
    ]);

    for (const row of (menuRows ?? []) as { id: string; station: string | null }[]) {
      stationByItem.set(row.id, stationForDish(row.station));
    }
    for (const row of (allergenRows ?? []) as { item_id: string; allergen: string }[]) {
      const list = allergensByItem.get(row.item_id) ?? [];
      list.push(row.allergen);
      allergensByItem.set(row.item_id, list);
    }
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
      course: Number(line.course_no ?? 1),
      sentRound: Number(line.sent_round ?? 1),
      firedAt: line.fired_at,
      station: line.menu_item_id ? (stationByItem.get(line.menu_item_id) ?? "kitchen") : "kitchen",
      allergens: line.menu_item_id ? (allergensByItem.get(line.menu_item_id) ?? []) : [],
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
    requestedFor: order.requested_for,
    priority: Boolean(order.kds_priority),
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

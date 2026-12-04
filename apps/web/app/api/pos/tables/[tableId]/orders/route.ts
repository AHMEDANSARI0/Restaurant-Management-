import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { tableLabel } from "@/lib/tables/board";
import { error as logError } from "@/lib/logger";

/**
 * Phase 24 — table ka poora bill.
 *
 * Dine-in mein ek table par kai order ho sakte hain (rounds, ya merge ke baad).
 * Cashier ko ek jagah sab dikhne chahiye: kaunsa order, kitna, kitna baqi —
 * taake ek ek karke settle kar sake (aur split bhi).
 */

const paramsSchema = z.object({ tableId: z.string().uuid() });

const LIVE_STATUSES = ["open", "sent_to_kitchen", "ready", "served"] as const;
const ROUND_STATUSES = [...LIVE_STATUSES, "completed"] as const;

type OrderRow = {
  id: string;
  order_number: number;
  status: string;
  order_type: string;
  total_minor: number;
  addon_of: string | null;
  addon_round: number;
  created_at: string;
};

function roundsSince(): string {
  return new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ tableId: string }> },
): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json({ error: "invalid_table" }, { status: 400 });

  const admin = createAdminClient();

  const { data: table, error: tableError } = await admin
    .from("dining_tables")
    .select("id, code, name, seats")
    .eq("tenant_id", session.tenantId)
    .eq("branch_id", session.branchId)
    .eq("id", parsed.data.tableId)
    .maybeSingle();

  if (tableError) {
    logError("pos.table_bill.table_failed", { error: tableError.message });
    return NextResponse.json({ error: "table_failed" }, { status: 500 });
  }

  if (!table) return NextResponse.json({ error: "unknown_table" }, { status: 404 });

  const { data: orderRows, error: orderError } = await admin
    .from("orders")
    .select("id, order_number, status, order_type, total_minor, addon_of, addon_round, created_at")
    .eq("tenant_id", session.tenantId)
    .eq("branch_id", session.branchId)
    .eq("table_id", parsed.data.tableId)
    .in("status", [...ROUND_STATUSES])
    .gte("created_at", roundsSince())
    .order("created_at", { ascending: true });

  if (orderError) {
    logError("pos.table_bill.orders_failed", { error: orderError.message });
    return NextResponse.json({ error: "orders_failed" }, { status: 500 });
  }

  const rows = (orderRows ?? []) as OrderRow[];
  const dueById = new Map<string, { paid: number; due: number }>();

  if (rows.length > 0) {
    const { data: statusRows } = await admin
      .from("order_payment_status")
      .select("order_id, paid_minor, due_minor")
      .in(
        "order_id",
        rows.map((row) => row.id),
      );

    for (const row of (statusRows ?? []) as { order_id: string; paid_minor: number; due_minor: number }[]) {
      dueById.set(row.order_id, { paid: Number(row.paid_minor ?? 0), due: Number(row.due_minor ?? 0) });
    }
  }

  const orders = rows.map((row) => {
    const status = dueById.get(row.id);
    const totalMinor = Number(row.total_minor ?? 0);
    const paidMinor = status?.paid ?? 0;
    return {
      id: row.id,
      orderNumber: Number(row.order_number),
      status: row.status,
      orderType: row.order_type,
      totalMinor,
      paidMinor,
      // payment status na mile to poora bill baqi — kam na dikhe
      dueMinor: status?.due ?? totalMinor,
      addonRound: Number(row.addon_round ?? 1),
      addonOf: row.addon_of,
      settled: row.status !== "voided" && (status?.due ?? totalMinor) === 0,
      createdAt: row.created_at,
    };
  });

  const latest = orders.length > 0 ? orders[orders.length - 1] : null;

  return NextResponse.json({
    table: {
      id: table.id as string,
      code: table.code as string,
      label: tableLabel({ code: table.code as string, name: (table.name as string | null) ?? null }),
      seats: Number(table.seats ?? 4),
    },
    orders,
    totals: {
      totalMinor: orders.reduce((sum, order) => sum + order.totalMinor, 0),
      paidMinor: orders.reduce((sum, order) => sum + order.paidMinor, 0),
      dueMinor: orders.reduce((sum, order) => sum + order.dueMinor, 0),
    },
    rounds: {
      count: orders.length,
      lastRound: orders.reduce((highest, order) => Math.max(highest, order.addonRound), 0),
      addonReady: Boolean(latest && latest.settled),
      addonParentId: latest && latest.settled ? latest.id : null,
    },
  });
}

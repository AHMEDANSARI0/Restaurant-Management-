import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { error as logError } from "@/lib/logger";
import type { PayableItem } from "@/lib/payments/item-split";

/**
 * Phase 29 — order ki lines aur har line par kitna mil chuka hai.
 *
 * Item-wise split ke liye: cashier ko dikhna chahiye kaunsi cheez baqi hai
 * (quantity aur paisa dono). Jo mil gaya wo list se nikal jata hai.
 */

const paramsSchema = z.object({ orderId: z.string().uuid() });

type ItemRow = {
  id: string;
  name: string;
  quantity_milli: number;
  total_minor: number;
  paid_quantity_milli: number | null;
  paid_minor: number | null;
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json({ error: "invalid_order" }, { status: 400 });

  const admin = createAdminClient();

  const { data: order, error: orderError } = await admin
    .from("orders")
    .select("id, order_number, status, total_minor")
    .eq("tenant_id", session.tenantId)
    .eq("id", parsed.data.orderId)
    .maybeSingle();

  if (orderError) {
    logError("pos.order_items.order_failed", { error: orderError.message });
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }

  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data: rows, error } = await admin
    .from("order_item_paid")
    .select("order_item_id, line_no, name, quantity_milli, total_minor, paid_quantity_milli, paid_minor")
    .eq("tenant_id", session.tenantId)
    .eq("order_id", parsed.data.orderId)
    .order("line_no", { ascending: true });

  if (error) {
    logError("pos.order_items.lines_failed", { error: error.message });
    return NextResponse.json({ error: "lines_failed" }, { status: 500 });
  }

  const { data: labels } = await admin
    .from("order_items")
    .select("id, guest_label")
    .eq("tenant_id", session.tenantId)
    .eq("order_id", parsed.data.orderId);

  const guestByItem = new Map<string, string | null>();
  for (const row of labels ?? []) {
    guestByItem.set(row.id as string, (row.guest_label as string | null) ?? null);
  }

  const items: PayableItem[] = ((rows ?? []) as unknown as (ItemRow & { order_item_id: string })[]).map(
    (row) => ({
      id: row.order_item_id,
      name: row.name,
      quantityMilli: Number(row.quantity_milli),
      totalMinor: Number(row.total_minor),
      paidQuantityMilli: Number(row.paid_quantity_milli ?? 0),
      paidMinor: Number(row.paid_minor ?? 0),
      guestLabel: guestByItem.get(row.order_item_id) ?? null,
    }),
  );

  return NextResponse.json({
    order: {
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      totalMinor: Number(order.total_minor),
    },
    items,
  });
}

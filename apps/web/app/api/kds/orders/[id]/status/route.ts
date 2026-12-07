import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { canTransition, isOrderStatus } from "@/lib/orders/status";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { notifyOrderReady } from "@/lib/notifications/events";
import { originGuard } from "@/lib/http/origin";

const bodySchema = z.object({
  status: z.string().min(1),
  reason: z.string().max(200).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id) return NextResponse.json({ error: "missing_order" }, { status: 400 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success || !isOrderStatus(parsed.data.status)) {
    return NextResponse.json({ error: "invalid_status" }, { status: 400 });
  }

  const supabase = createAdminClient();
  const { data: order } = await supabase
    .from("orders")
    .select("id, status, tenant_id, branch_id, order_number")
    .eq("tenant_id", session.tenantId)
    .eq("id", id)
    .maybeSingle();

  if (!order) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (!isOrderStatus(order.status as string)) {
    return NextResponse.json({ error: "invalid_current_status" }, { status: 409 });
  }

  if (!canTransition(order.status as never, parsed.data.status)) {
    return NextResponse.json(
      { error: "invalid_transition", from: order.status, to: parsed.data.status },
      { status: 409 },
    );
  }

  const { data, error } = await supabase.rpc("transition_order_status", {
    p_order: id,
    p_to: parsed.data.status,
    p_changed_by: session.profileId,
    p_reason: parsed.data.reason ?? null,
  });

  if (error) {
    logError("kds.transition_failed", { error: error.message, orderId: id });
    return NextResponse.json({ error: "transition_failed" }, { status: 500 });
  }

  const row = (Array.isArray(data) ? data[0] : data) as { status: string } | undefined;

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: "order.status_changed",
    entityType: "order",
    entityId: id,
    before: { status: order.status },
    after: { status: row?.status ?? parsed.data.status },
    correlationId: request.headers.get("x-correlation-id"),
  });

  // Phase 12: "order ready" alert (agar settings mein on hai)
  if ((row?.status ?? parsed.data.status) === "ready") {
    void notifyOrderReady({
      tenantId: session.tenantId,
      branchId: session.branchId,
      orderId: id,
      orderNumber: order.order_number as number,
      createdBy: session.profileId,
    });
  }

  return NextResponse.json({ orderId: id, status: row?.status ?? parsed.data.status });
}

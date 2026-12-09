import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import {
  canMove,
  isKdsStage,
  isTerminal,
  orderStatusForStage,
  stageForOrderStatus,
  type KdsOrderType,
} from "@/lib/kds/stage";

const bodySchema = z.object({
  stage: z.string().min(1),
  reason: z.string().max(200).optional(),
});

/**
 * Phase 53 — KDS stage badalna. Server khud transition check karta hai (invalid → 409),
 * `order_status_events` mein likhta hai, aur orders.status ko sync rakhta hai.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = originGuard(request);
  if (guard) return guard;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success || !isKdsStage(parsed.data.stage)) {
    return NextResponse.json({ error: "invalid_stage" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, tenant_id, status, order_type, kds_priority")
    .eq("tenant_id", session.tenantId)
    .eq("id", id)
    .maybeSingle();

  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const row = order as { status: string; order_type: KdsOrderType };
  const from = stageForOrderStatus(row.status, row.order_type);
  const to = parsed.data.stage;

  if (from === to) {
    return NextResponse.json({ error: "same_stage", stage: to }, { status: 400 });
  }

  if (!canMove(from, to, row.order_type)) {
    return NextResponse.json(
      { error: "invalid_transition", from, to, allowed: isTerminal(from) ? [] : undefined },
      { status: 409 },
    );
  }

  const nextStatus = orderStatusForStage(to);
  const { error } = await admin
    .from("orders")
    .update({ status: nextStatus })
    .eq("tenant_id", session.tenantId)
    .eq("id", id);

  if (error) {
    logError("kds.stage_failed", { error: error.message, orderId: id });
    return NextResponse.json({ error: "stage_failed" }, { status: 500 });
  }

  await admin.from("order_status_events").insert({
    tenant_id: session.tenantId,
    order_id: id,
    from_status: row.status,
    to_status: nextStatus,
    reason: parsed.data.reason ?? `kds:${to}`,
    changed_by: session.profileId ?? null,
  });

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: "kds.stage_changed",
    entityType: "order",
    entityId: id,
    before: { stage: from, status: row.status },
    after: { stage: to, status: nextStatus },
  });

  return NextResponse.json({ ok: true, stage: to, status: nextStatus });
}

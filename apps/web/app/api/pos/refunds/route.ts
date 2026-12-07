import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { refundRequestSchema } from "@restaurant/validators";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { apiTr } from "@/lib/i18n/api";
import { notifyRefund } from "@/lib/notifications/events";
import { originGuard } from "@/lib/http/origin";

const MANAGER_ROLES = new Set(["owner", "manager"]);

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!MANAGER_ROLES.has(session.role)) {
    return NextResponse.json(
      { error: "manager_only", message: tr("Refund sirf manager ya owner kar sakta hai.") },
      { status: 403 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = refundRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const input = parsed.data;
  const supabase = createAdminClient();

  const { data: order } = await supabase
    .from("orders")
    .select("id, order_number, status")
    .eq("tenant_id", session.tenantId)
    .eq("id", input.orderId)
    .maybeSingle();

  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data, error } = await supabase.rpc("record_refund", {
    p_payload: {
      tenant_id: session.tenantId,
      order_id: input.orderId,
      client_refund_id: input.clientRefundId,
      amount_minor: input.amountMinor,
      method_code: input.methodCode,
      reason: input.reason,
      approved_by: session.profileId,
      payment_id: input.paymentId ?? null,
    },
  });

  if (error) {
    logError("pos.refund.failed", { error: error.message });
    if (error.message.includes("exceeds refundable")) {
      return NextResponse.json(
        { error: "amount_too_high", message: tr("Refund paid amount se zyada hai.") },
        { status: 409 },
      );
    }
    if (error.message.includes("voided order")) {
      return NextResponse.json({ error: "voided_order" }, { status: 409 });
    }
    return NextResponse.json({ error: "refund_failed" }, { status: 500 });
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { refund_id: string; refunded_minor: number; refundable_minor: number; idempotent: boolean }
    | undefined;

  if (!row) return NextResponse.json({ error: "refund_failed" }, { status: 500 });

  if (!row.idempotent) {
    await writeAudit({
      tenantId: session.tenantId,
      actorId: session.profileId,
      action: "refund.recorded",
      entityType: "order",
      entityId: input.orderId,
      after: {
        amountMinor: input.amountMinor,
        method: input.methodCode,
        orderNumber: order.order_number,
      },
    });
  }

  if (!row.idempotent) {
    void notifyRefund({
      tenantId: session.tenantId,
      branchId: session.branchId,
      refundId: row.refund_id,
      orderNumber: order.order_number,
      amountMinor: input.amountMinor,
      reason: input.reason,
      createdBy: session.profileId,
    });
  }

  return NextResponse.json({
    refundId: row.refund_id,
    refundedMinor: Number(row.refunded_minor),
    refundableMinor: Number(row.refundable_minor),
    idempotent: row.idempotent,
  });
}

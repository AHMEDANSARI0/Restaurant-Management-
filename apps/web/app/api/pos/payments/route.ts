import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { recordPaymentSchema } from "@restaurant/validators";
import { allocationsTotal, type Allocation } from "@/lib/payments/item-split";
import { validateTender, TENDER_ERRORS, type PaymentMethodCode } from "@/lib/payments/tender";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { originGuard } from "@/lib/http/origin";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = recordPaymentSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const input = parsed.data;
  const supabase = createAdminClient();

  const { data: order } = await supabase
    .from("orders")
    .select("id, total_minor, status, tenant_id, order_number")
    .eq("tenant_id", session.tenantId)
    .eq("id", input.orderId)
    .maybeSingle();

  if (!order) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { data: status } = await supabase
    .from("order_payment_status")
    .select("paid_minor, due_minor")
    .eq("order_id", input.orderId)
    .maybeSingle();

  const dueMinor = Number(status?.due_minor ?? order.total_minor);

  const decision = validateTender({
    method: input.methodCode as PaymentMethodCode,
    amountMinor: input.amountMinor,
    tenderedMinor: input.tenderedMinor,
    dueMinor,
  });

  if (!decision.ok) {
    return NextResponse.json(
      { error: decision.error, message: TENDER_ERRORS[decision.error] },
      { status: 409 },
    );
  }

  if (input.methodCode === "wallet_transfer" && !input.proofPath && !input.reference) {
    return NextResponse.json(
      { error: "proof_required", message: "Upload a transfer proof or enter a reference." },
      { status: 409 },
    );
  }

  // Phase 29 — item-wise split: lines ka jorh payment ke barabar hona chahiye
  const allocations: Allocation[] = input.allocations ?? [];

  if (allocations.length > 0) {
    const allocated = allocationsTotal(allocations);
    const duplicate = new Set(allocations.map((row) => row.orderItemId)).size !== allocations.length;

    if (duplicate || allocated !== decision.amountMinor) {
      return NextResponse.json(
        { error: "allocation_mismatch", message: "The selected items do not add up to the payment amount." },
        { status: 409 },
      );
    }
  }

  const { data, error } = await supabase.rpc("record_payment", {
    p_payload: {
      tenant_id: session.tenantId,
      order_id: input.orderId,
      client_payment_id: input.clientPaymentId,
      method_code: input.methodCode,
      amount_minor: decision.amountMinor,
      tendered_minor: decision.tenderedMinor,
      reference: input.reference ?? null,
      proof_path: input.proofPath ?? null,
      received_by: session.profileId,
      shift_id: input.shiftId ?? null,
    },
  });

  if (error) {
    logError("pos.payment.failed", { error: error.message });
    return NextResponse.json({ error: "payment_failed" }, { status: 500 });
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { payment_id: string; paid_minor: number; due_minor: number; change_minor: number; idempotent: boolean }
    | undefined;

  if (!row) return NextResponse.json({ error: "payment_failed" }, { status: 500 });

  // Phase 29 — lines likhna (idempotent payment par dobara nahi)
  if (allocations.length > 0 && !row.idempotent) {
    const { error: itemsError } = await supabase.rpc("record_payment_items", {
      p_payload: {
        tenant_id: session.tenantId,
        payment_id: row.payment_id,
        items: allocations.map((allocation) => ({
          order_item_id: allocation.orderItemId,
          quantity_milli: allocation.quantityMilli,
          amount_minor: allocation.amountMinor,
        })),
      },
    });

    if (itemsError) {
      logError("pos.payment.items_failed", { error: itemsError.message });
      return NextResponse.json(
        { error: "items_failed", message: itemsError.message, paymentId: row.payment_id },
        { status: 409 },
      );
    }
  }

  if (!row.idempotent) {
    await writeAudit({
      tenantId: session.tenantId,
      actorId: session.profileId,
      action: "payment.recorded",
      entityType: "order",
      entityId: input.orderId,
      after: {
      method: input.methodCode,
      amountMinor: decision.amountMinor,
      orderNumber: order.order_number,
      items: allocations.length,
    },
      correlationId: request.headers.get("x-correlation-id"),
    });
  }

  return NextResponse.json({
    paymentId: row.payment_id,
    paidMinor: Number(row.paid_minor),
    dueMinor: Number(row.due_minor),
    changeMinor: Number(row.change_minor),
    idempotent: row.idempotent,
  });
}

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
import { requireSensitive } from "@/lib/auth/permission-service";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { idleState } from "@/lib/auth/idle";
import { ipFromHeaders } from "@/lib/security/events";
import { createHash } from "node:crypto";
import { overrideDecision } from "@/lib/auth/override-policy";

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

  // Phase 57 — role ke bajaye permission (role_permissions se, DB sach).
  // Tenant apne role bana sake, aur har mana hone par security event likha jaye.
  try {
    await requireSensitive({
      tenantId: session.tenantId,
      role: session.role,
      profileId: session.profileId,
      branchId: session.branchId,
      action: "refund",
      ip: ipFromHeaders(request.headers),
    });
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      return NextResponse.json(
        { error: "forbidden", message: tr("Refund sirf manager ya owner kar sakta hai.") },
        { status: 403 },
      );
    }
    throw err;
  }

  // Phase 57 — idle session se paisa wapas nahi hota: pehle PIN dobara.
  const security = await loadSecuritySettings(session.tenantId);
  if (
    idleState({
      lastActivity: session.lastActivity,
      now: Date.now(),
      idleMinutes: security.idleMinutes,
    }) === "locked"
  ) {
    return NextResponse.json(
      { error: "idle_expired", message: tr("The session timed out — enter the PIN again.") },
      { status: 401 },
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

  // Phase 58 — limit se zyada refund par manager ka one-time token.
  // (Manager khud karta hai to `manager_role` — token ki zaroorat nahi.)
  const approval = overrideDecision({
    action: "refund",
    role: session.role,
    amountMinor: input.amountMinor,
  });

  if (approval.needsApproval) {
    if (!input.overrideToken) {
      return NextResponse.json(
        {
          error: "manager_approval_required",
          reason: approval.reason,
          message: tr("This refund needs a manager PIN."),
        },
        { status: 403 },
      );
    }

    const tokenHash = createHash("sha256").update(input.overrideToken).digest("hex");
    const { data: consumed, error: consumeError } = await supabase.rpc("consume_manager_override", {
      p_payload: {
        tenant_id: session.tenantId,
        token_hash: tokenHash,
        action: "refund",
        order_id: input.orderId,
      },
    });

    if (consumeError) {
      logError("pos.refund.override_failed", { error: consumeError.message });
      return NextResponse.json({ error: "override_failed" }, { status: 500 });
    }

    if (consumed !== true) {
      return NextResponse.json(
        {
          error: "override_invalid",
          message: tr("That manager approval has expired or was already used."),
        },
        { status: 403 },
      );
    }
  }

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

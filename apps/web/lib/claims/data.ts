import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import {
  mapClaimError,
  parseClaims,
  parsePublicBill,
  type ClaimRow,
  type PublicBill,
} from "@/lib/claims/claims";

export type ClaimResult = { ok: true; status: string; paymentId?: string; dueMinor?: number } | { ok: false; error: string };

export async function loadClaimQueue(input: {
  tenantId: string;
  branchId?: string | null;
  tableId?: string | null;
  all?: boolean;
  limit?: number;
}): Promise<ClaimRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payment_claim_queue", {
    p_payload: {
      tenant_id: input.tenantId,
      branch_id: input.branchId ?? null,
      table_id: input.tableId ?? null,
      all: input.all ?? false,
      limit: input.limit ?? 50,
    },
  });

  if (error) {
    logError("claims.queue_failed", { error: error.message });
    return [];
  }

  return parseClaims(data);
}

export async function loadPublicBill(token: string): Promise<PublicBill | null> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("public_claim_view", { p_token: token });
  if (error) {
    logError("claims.public_view_failed", { error: error.message });
    return null;
  }

  return parsePublicBill(data as Record<string, unknown> | null);
}

export async function createClaim(input: {
  orderToken?: string | null;
  orderId?: string | null;
  methodCode: string;
  reference: string;
  note?: string | null;
  staffId?: string | null;
}): Promise<ClaimResult & { claimId?: string; amountMinor?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payment_claim_create", {
    p_payload: {
      order_public_token: input.orderToken ?? null,
      order_id: input.orderId ?? null,
      method_code: input.methodCode,
      reference: input.reference,
      note: input.note ?? null,
      claimed_from: input.staffId ? "staff" : "guest",
      staff_id: input.staffId ?? null,
    },
  });

  if (error) {
    logError("claims.create_failed", { error: error.message });
    return { ok: false, error: mapClaimError(error.message) };
  }

  const row = data as { claim_id?: string; status?: string; amount_minor?: number } | null;

  return {
    ok: true,
    status: String(row?.status ?? "pending"),
    claimId: row?.claim_id,
    amountMinor: Number(row?.amount_minor ?? 0),
  };
}

export async function confirmClaim(input: {
  tenantId: string;
  claimId: string;
  confirmedBy: string;
  shiftId?: string | null;
}): Promise<ClaimResult & { idempotent?: boolean; amountMinor?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payment_claim_confirm", {
    p_payload: {
      tenant_id: input.tenantId,
      claim_id: input.claimId,
      confirmed_by: input.confirmedBy,
      shift_id: input.shiftId ?? null,
    },
  });

  if (error) {
    logError("claims.confirm_failed", { error: error.message });
    return { ok: false, error: mapClaimError(error.message) };
  }

  const row = data as
    | {
        status?: string;
        payment_id?: string;
        due_minor?: number;
        idempotent?: boolean;
        claimed_minor?: number;
        reason?: string;
      }
    | null;

  if (row?.status === "expired") {
    return { ok: false, error: "bill_changed" };
  }

  return {
    ok: true,
    status: String(row?.status ?? "confirmed"),
    paymentId: row?.payment_id,
    dueMinor: Number(row?.due_minor ?? 0),
    idempotent: Boolean(row?.idempotent),
  };
}

export async function decideClaim(input: {
  tenantId: string;
  claimId: string;
  decidedBy?: string | null;
  status: "rejected" | "cancelled";
  reason?: string | null;
}): Promise<ClaimResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payment_claim_decide", {
    p_payload: {
      tenant_id: input.tenantId,
      claim_id: input.claimId,
      decided_by: input.decidedBy ?? null,
      status: input.status,
      reason: input.reason ?? null,
    },
  });

  if (error) {
    logError("claims.decide_failed", { error: error.message });
    return { ok: false, error: mapClaimError(error.message) };
  }

  return { ok: true, status: String((data as { status?: string } | null)?.status ?? input.status) };
}

export async function reconcileClaim(input: {
  tenantId: string;
  claimId: string;
  reconciledBy: string;
}): Promise<ClaimResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("payment_claim_reconcile", {
    p_payload: {
      tenant_id: input.tenantId,
      claim_id: input.claimId,
      reconciled_by: input.reconciledBy,
    },
  });

  if (error) {
    logError("claims.reconcile_failed", { error: error.message });
    return { ok: false, error: mapClaimError(error.message) };
  }

  return { ok: true, status: "reconciled" };
}

export async function loadApprovalThreshold(tenantId: string): Promise<number> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("claim_approval_threshold_minor", { p_tenant: tenantId });
  if (error) return 1_000_000;
  return Number(data ?? 1_000_000);
}

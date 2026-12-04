import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import { assignableStaff, type ServiceStaff } from "@/lib/tables/board";

/**
 * Phase 23 — table service ke server calls.
 *
 *   * waiter assign / clear  → assign_table_waiter (DB bhi check karta hai same tenant + staff)
 *   * table move / merge     → move_table_orders (ek hi transaction: saare chalu order ya koi nahi)
 *
 * Dono kaam DB function se hote hain taake aadha adhoora na ho.
 */

export async function listServiceStaff(tenantId: string): Promise<ServiceStaff[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id, full_name, role, is_active")
    .eq("tenant_id", tenantId)
    .order("full_name");

  if (error) {
    logError("tables.staff_list_failed", { error: error.message });
    return [];
  }

  return assignableStaff(
    ((data ?? []) as { id: string; full_name: string; role: string; is_active: boolean }[]).map((row) => ({
      id: row.id,
      fullName: row.full_name,
      role: row.role,
      isActive: Boolean(row.is_active),
    })),
  );
}

export async function assignTableWaiter(input: {
  tenantId: string;
  tableId: string;
  waiterId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("assign_table_waiter", {
    p_tenant: input.tenantId,
    p_table: input.tableId,
    p_waiter: input.waiterId,
  });

  if (error) {
    logError("tables.assign_waiter_failed", { error: error.message });
    return { ok: false, error: "assign-failed" };
  }
  return { ok: true };
}

export type MoveResult =
  | { ok: true; moved: number; kind: "move" | "merge" }
  | { ok: false; error: string };

/**
 * Table par jo order chalu hain unhein doosri table par le jao.
 * `kind` = target par pehle se order thay (merge) ya nahi (move).
 */
export async function moveTableOrders(input: {
  tenantId: string;
  branchId: string;
  fromTableId: string;
  toTableId: string;
}): Promise<MoveResult> {
  if (input.fromTableId === input.toTableId) return { ok: false, error: "same-table" };

  const admin = createAdminClient();

  // pehle dekhein target par kuch hai ya nahi — sirf label ke liye (merge vs move)
  const { count } = await admin
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", input.tenantId)
    .eq("branch_id", input.branchId)
    .eq("table_id", input.toTableId)
    .in("status", ["open", "sent_to_kitchen", "ready", "served"]);

  const targetBusy = (count ?? 0) > 0;

  const { data, error } = await admin.rpc("move_table_orders", {
    p_tenant: input.tenantId,
    p_branch: input.branchId,
    p_from: input.fromTableId,
    p_to: input.toTableId,
  });

  if (error) {
    logError("tables.move_failed", { error: error.message });
    const message = error.message ?? "";
    if (message.includes("not found or inactive")) return { ok: false, error: "target-inactive" };
    if (message.includes("same table")) return { ok: false, error: "same-table" };
    return { ok: false, error: "move-failed" };
  }

  const moved = Number(data ?? 0);
  if (moved === 0) return { ok: false, error: "nothing-to-move" };

  return { ok: true, moved, kind: targetBusy ? "merge" : "move" };
}

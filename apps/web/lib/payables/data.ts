import { createAdminClient } from "@/lib/supabase/admin";
import type { BillLike } from "@/lib/payables/payables";

export type SupplierOption = { id: string; name: string };

export type BillRow = BillLike & {
  branchId: string;
  notes: string | null;
  voidReason: string | null;
  createdAt: string;
};

type BillDbRow = {
  id: string;
  branch_id: string;
  supplier_id: string;
  bill_number: string;
  bill_date: string;
  due_date: string;
  amount_minor: number;
  notes: string | null;
  status: string;
  void_reason: string | null;
  created_at: string;
};

export async function listSupplierOptions(tenantId: string): Promise<SupplierOption[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("suppliers")
    .select("id, name, is_active")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });

  if (error) {
    console.error("listSupplierOptions failed", error.message);
    return [];
  }

  return (data ?? [])
    .filter((row) => row.is_active !== false)
    .map((row) => ({ id: row.id as string, name: row.name as string }));
}

export async function loadBills(
  tenantId: string,
  branchId: string,
  options: { supplierId?: string | null; includeVoid?: boolean; limit?: number } = {},
): Promise<BillRow[]> {
  const admin = createAdminClient();
  let query = admin
    .from("supplier_bills")
    .select(
      "id, branch_id, supplier_id, bill_number, bill_date, due_date, amount_minor, notes, status, void_reason, created_at",
    )
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .order("due_date", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 200);

  if (options.supplierId) query = query.eq("supplier_id", options.supplierId);
  if (!options.includeVoid) query = query.neq("status", "void");

  const { data, error } = await query;
  if (error) {
    console.error("loadBills failed", error.message);
    return [];
  }

  const rows = (data ?? []) as BillDbRow[];
  if (rows.length === 0) return [];

  const [suppliers, payments, credits] = await Promise.all([
    admin.from("suppliers").select("id, name").eq("tenant_id", tenantId),
    admin
      .from("supplier_bill_payments")
      .select("bill_id, amount_minor")
      .eq("tenant_id", tenantId)
      .in("bill_id", rows.map((row) => row.id)),
    admin
      .from("supplier_credit_notes")
      .select("bill_id, amount_minor, status")
      .eq("tenant_id", tenantId)
      .eq("status", "open")
      .in("bill_id", rows.map((row) => row.id)),
  ]);

  const supplierName = new Map<string, string>();
  for (const supplier of suppliers.data ?? []) {
    supplierName.set(supplier.id as string, supplier.name as string);
  }

  const paidByBill = new Map<string, number>();
  for (const payment of payments.data ?? []) {
    const billId = payment.bill_id as string;
    paidByBill.set(billId, (paidByBill.get(billId) ?? 0) + Number(payment.amount_minor ?? 0));
  }

  const creditByBill = new Map<string, number>();
  for (const credit of credits.data ?? []) {
    const billId = credit.bill_id as string;
    creditByBill.set(billId, (creditByBill.get(billId) ?? 0) + Number(credit.amount_minor ?? 0));
  }

  return rows.map((row) => ({
    id: row.id,
    branchId: row.branch_id,
    supplierId: row.supplier_id,
    supplierName: supplierName.get(row.supplier_id) ?? "—",
    billNumber: row.bill_number,
    billDate: row.bill_date,
    dueDate: row.due_date,
    amountMinor: Number(row.amount_minor ?? 0),
    paidMinor: paidByBill.get(row.id) ?? 0,
    creditMinor: creditByBill.get(row.id) ?? 0,
    status: row.status,
    notes: row.notes,
    voidReason: row.void_reason,
    createdAt: row.created_at,
  }));
}

export type BillPayment = {
  id: string;
  amountMinor: number;
  methodCode: string;
  reference: string | null;
  paidOn: string;
};

export async function loadBillPayments(
  tenantId: string,
  billIds: readonly string[],
): Promise<Map<string, BillPayment[]>> {
  const map = new Map<string, BillPayment[]>();
  if (billIds.length === 0) return map;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("supplier_bill_payments")
    .select("id, bill_id, amount_minor, method_code, reference, paid_on")
    .eq("tenant_id", tenantId)
    .in("bill_id", [...billIds])
    .order("paid_on", { ascending: false });

  if (error) {
    console.error("loadBillPayments failed", error.message);
    return map;
  }

  for (const row of data ?? []) {
    const billId = row.bill_id as string;
    const list = map.get(billId) ?? [];
    list.push({
      id: row.id as string,
      amountMinor: Number(row.amount_minor ?? 0),
      methodCode: row.method_code as string,
      reference: (row.reference as string | null) ?? null,
      paidOn: row.paid_on as string,
    });
    map.set(billId, list);
  }

  return map;
}

export type SaveBillResult = { ok: true; billId: string; idempotent: boolean } | { ok: false; error: string };

export async function saveBill(input: {
  tenantId: string;
  branchId: string;
  supplierId: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  amountMinor: number;
  notes?: string | null;
  createdBy?: string | null;
}): Promise<SaveBillResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payable_save_bill", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      supplier_id: input.supplierId,
      bill_number: input.billNumber,
      bill_date: input.billDate,
      due_date: input.dueDate,
      amount_minor: input.amountMinor,
      notes: input.notes ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) return { ok: false, error: mapError(error.message) };

  const raw = data as { bill_id: string; idempotent: boolean };
  return { ok: true, billId: raw.bill_id, idempotent: Boolean(raw.idempotent) };
}

export type PayBillResult =
  | { ok: true; paymentId: string; paidMinor: number; dueMinor: number; idempotent: boolean }
  | { ok: false; error: string };

export async function payBill(input: {
  tenantId: string;
  billId: string;
  clientPaymentId: string;
  amountMinor: number;
  methodCode: string;
  reference?: string | null;
  paidOn?: string | null;
  createdBy?: string | null;
}): Promise<PayBillResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payable_pay_bill", {
    p: {
      tenant_id: input.tenantId,
      bill_id: input.billId,
      client_payment_id: input.clientPaymentId,
      amount_minor: input.amountMinor,
      method_code: input.methodCode,
      reference: input.reference ?? null,
      paid_on: input.paidOn ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) return { ok: false, error: mapError(error.message) };

  const raw = data as { payment_id: string; paid_minor: number; due_minor: number; idempotent: boolean };
  return {
    ok: true,
    paymentId: raw.payment_id,
    paidMinor: Number(raw.paid_minor),
    dueMinor: Number(raw.due_minor),
    idempotent: Boolean(raw.idempotent),
  };
}

export async function voidBill(input: {
  tenantId: string;
  billId: string;
  reason: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("payable_void_bill", {
    p: { tenant_id: input.tenantId, bill_id: input.billId, reason: input.reason },
  });

  if (error) return { ok: false, error: mapError(error.message) };
  return { ok: true };
}

export type AgingRow = {
  supplierId: string;
  supplierName: string;
  bills: number;
  totalMinor: number;
  dueMinor: number;
  currentMinor: number;
  d1_30Minor: number;
  d31_60Minor: number;
  d61_90Minor: number;
  d90PlusMinor: number;
  overdueMinor: number;
  worstDaysLate: number;
};

export async function loadAging(tenantId: string, branchId: string): Promise<AgingRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("supplier_aging", {
    p_tenant: tenantId,
    p_branch: branchId,
  });

  if (error || !data) {
    if (error) console.error("loadAging failed", error.message);
    return [];
  }

  return (data as Record<string, unknown>[]).map((row) => ({
    supplierId: String(row.supplier_id),
    supplierName: String(row.supplier_name),
    bills: Number(row.bills ?? 0),
    totalMinor: Number(row.total_minor ?? 0),
    dueMinor: Number(row.due_minor ?? 0),
    currentMinor: Number(row.current_minor ?? 0),
    d1_30Minor: Number(row.d1_30_minor ?? 0),
    d31_60Minor: Number(row.d31_60_minor ?? 0),
    d61_90Minor: Number(row.d61_90_minor ?? 0),
    d90PlusMinor: Number(row.d90_plus_minor ?? 0),
    overdueMinor: Number(row.overdue_minor ?? 0),
    worstDaysLate: Number(row.worst_days_late ?? 0),
  }));
}

export function mapError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("supplier not found")) return "supplier_missing";
  if (text.includes("branch not found")) return "branch_missing";
  if (text.includes("bill number is required")) return "bill_number";
  if (text.includes("amount must be positive")) return "amount";
  if (text.includes("due date cannot be before")) return "due_before_bill";
  if (text.includes("cannot be in the future")) return "future";
  if (text.includes("voided bill")) return "void";
  if (text.includes("already fully paid")) return "paid";
  if (text.includes("exceeds the due amount")) return "overpay";
  if (text.includes("already void")) return "already_void";
  if (text.includes("payments cannot be voided")) return "has_payments";
  if (text.includes("reason is required")) return "reason";
  if (text.includes("bill not found")) return "bill_missing";
  return "failed";
}

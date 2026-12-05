import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 48.1 — khata (customer udhaar).
 *
 * Dukan ka aadha kaam udhaar par chalta hai. Ye layer DB ke khata_* RPCs par baithi hai:
 * limit, charge, wasooli, maaf aur aging — sab server par calculate hote hain.
 */

export type KhataRow = {
  customerId: string;
  name: string | null;
  phone: string;
  balanceMinor: number;
  creditLimitMinor: number;
  availableMinor: number;
  isBlocked: boolean;
  dueDays: number;
  overdueDays: number;
  lastActivityAt: string | null;
};

export type KhataEntry = {
  id: string;
  kind: "charge" | "payment" | "adjustment" | "writeoff";
  amountMinor: number;
  method: string | null;
  reference: string | null;
  note: string | null;
  dueAt: string | null;
  orderId: string | null;
  createdAt: string;
  runningMinor: number;
};

export type KhataState = {
  customerId: string;
  balanceMinor: number;
  creditLimitMinor: number;
  availableMinor: number;
  dueDays: number;
  isBlocked: boolean;
  hasAccount: boolean;
  daysOverdue: number;
  isAdvance: boolean;
};

export type KhataAging = {
  b0_7_minor: number;
  b8_30_minor: number;
  b31_60_minor: number;
  b60p_minor: number;
  total_minor: number;
  customers_with_udhaar: number;
};

export const PAY_METHODS = ["cash", "jazzcash", "easypaisa", "bank", "card"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** Limit ke kitne qareeb — rang isi se, lafz UI se. */
export function khataTone(balanceMinor: number, limitMinor: number): "clear" | "ok" | "near" | "over" {
  if (balanceMinor <= 0) return "clear";
  if (limitMinor <= 0) return "over";
  const used = balanceMinor / limitMinor;
  if (used >= 1) return "over";
  if (used >= 0.8) return "near";
  return "ok";
}

/** "40 din purana" ka fasla — sirf number, lafz UI banata hai. */
export function overdueTone(days: number): "fresh" | "watch" | "old" {
  if (days <= 7) return "fresh";
  if (days <= 30) return "watch";
  return "old";
}

/** Kitna % limit use hui (progress bar ke liye, 0–100). */
export function limitUsedPct(balanceMinor: number, limitMinor: number): number {
  if (limitMinor <= 0) return balanceMinor > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((balanceMinor / limitMinor) * 100)));
}

const EMPTY_STATE: KhataState = {
  customerId: "",
  balanceMinor: 0,
  creditLimitMinor: 0,
  availableMinor: 0,
  dueDays: 15,
  isBlocked: false,
  hasAccount: false,
  daysOverdue: 0,
  isAdvance: false,
};

export async function loadKhataList(tenantId: string, onlyDue = false): Promise<KhataRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_list", { p: { tenant_id: tenantId, only_due: onlyDue } });
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    customerId: row.customer_id as string,
    name: (row.name as string | null) ?? null,
    phone: (row.phone as string) ?? "",
    balanceMinor: Number(row.balance_minor ?? 0),
    creditLimitMinor: Number(row.credit_limit_minor ?? 0),
    availableMinor: Number(row.available_minor ?? 0),
    isBlocked: Boolean(row.is_blocked),
    dueDays: Number(row.due_days ?? 15),
    overdueDays: Number(row.overdue_days ?? 0),
    lastActivityAt: (row.last_activity_at as string | null) ?? null,
  }));
}

export async function loadKhataAging(tenantId: string): Promise<KhataAging> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_aging", { p: { tenant_id: tenantId } });
  if (error || !data) {
    return { b0_7_minor: 0, b8_30_minor: 0, b31_60_minor: 0, b60p_minor: 0, total_minor: 0, customers_with_udhaar: 0 };
  }

  const row = data as Record<string, unknown>;
  return {
    b0_7_minor: Number(row.b0_7_minor ?? 0),
    b8_30_minor: Number(row.b8_30_minor ?? 0),
    b31_60_minor: Number(row.b31_60_minor ?? 0),
    b60p_minor: Number(row.b60p_minor ?? 0),
    total_minor: Number(row.total_minor ?? 0),
    customers_with_udhaar: Number(row.customers_with_udhaar ?? 0),
  };
}

export async function loadKhataState(tenantId: string, customerId: string): Promise<KhataState> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_state", { p: { tenant_id: tenantId, customer_id: customerId } });
  if (error || !data) return { ...EMPTY_STATE, customerId };

  const row = data as Record<string, unknown>;
  return {
    customerId: (row.customer_id as string) ?? customerId,
    balanceMinor: Number(row.balance_minor ?? 0),
    creditLimitMinor: Number(row.credit_limit_minor ?? 0),
    availableMinor: Number(row.available_minor ?? 0),
    dueDays: Number(row.due_days ?? 15),
    isBlocked: Boolean(row.is_blocked),
    hasAccount: Boolean(row.has_account),
    daysOverdue: Number(row.days_overdue ?? 0),
    isAdvance: Boolean(row.is_advance),
  };
}

export async function loadStatement(tenantId: string, customerId: string, limit = 100): Promise<KhataEntry[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_statement", {
    p: { tenant_id: tenantId, customer_id: customerId, limit },
  });
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    kind: (row.kind as KhataEntry["kind"]) ?? "charge",
    amountMinor: Number(row.amount_minor ?? 0),
    method: (row.method as string | null) ?? null,
    reference: (row.reference as string | null) ?? null,
    note: (row.note as string | null) ?? null,
    dueAt: (row.due_at as string | null) ?? null,
    orderId: (row.order_id as string | null) ?? null,
    createdAt: row.created_at as string,
    runningMinor: Number(row.running_minor ?? 0),
  }));
}

function mapError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes('k0001') || text.includes('limit se zyada')) return "over_limit";
  if (text.includes('k0002') || text.includes('khata band')) return "blocked";
  if (text.includes('k0003') || text.includes('limit rakhein')) return "no_limit";
  if (text.includes('wajah')) return "reason_required";
  return "failed";
}

export async function setKhataLimit(input: {
  tenantId: string;
  customerId: string;
  creditLimitMinor: number;
  dueDays?: number;
  isBlocked?: boolean;
  note?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("khata_set_limit", {
    p: {
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      credit_limit_minor: input.creditLimitMinor,
      due_days: input.dueDays ?? 15,
      is_blocked: input.isBlocked ?? false,
      note: input.note ?? "",
    },
  });
  return error ? { ok: false, error: mapError(error.message ?? "") } : { ok: true };
}

export async function chargeKhata(input: {
  tenantId: string;
  customerId: string;
  amountMinor: number;
  dueDays?: number;
  orderId?: string | null;
  note?: string | null;
}): Promise<{ ok: boolean; error?: string; balanceMinor?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_charge", {
    p: {
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      amount_minor: input.amountMinor,
      due_days: input.dueDays ?? null,
      order_id: input.orderId ?? "",
      note: input.note ?? "",
    },
  });

  if (error) return { ok: false, error: mapError(error.message ?? "") };
  const row = data as Record<string, unknown> | null;
  return { ok: true, balanceMinor: Number(row?.balance_minor ?? 0) };
}

export async function payKhata(input: {
  tenantId: string;
  customerId: string;
  amountMinor: number;
  method: PayMethod;
  reference?: string | null;
  note?: string | null;
}): Promise<{ ok: boolean; error?: string; balanceMinor?: number; isAdvance?: boolean }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("khata_pay", {
    p: {
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      amount_minor: input.amountMinor,
      method: input.method,
      reference: input.reference ?? "",
      note: input.note ?? "",
    },
  });

  if (error) return { ok: false, error: mapError(error.message ?? "") };
  const row = data as Record<string, unknown> | null;
  return {
    ok: true,
    balanceMinor: Number(row?.balance_minor ?? 0),
    isAdvance: Boolean(row?.is_advance),
  };
}

export async function writeoffKhata(input: {
  tenantId: string;
  customerId: string;
  amountMinor: number;
  note: string;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("khata_writeoff", {
    p: {
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      amount_minor: input.amountMinor,
      note: input.note.trim().slice(0, 300),
    },
  });
  return error ? { ok: false, error: mapError(error.message ?? "") } : { ok: true };
}

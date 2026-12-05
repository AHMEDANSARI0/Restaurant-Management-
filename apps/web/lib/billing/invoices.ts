import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 47.2 — subscription invoices + dunning.
 * Paisa sirf `subscription_invoice_pay` se "paid" hota hai (claim se nahi),
 * aur dunning ka har attempt record hota hai (delete nahi hota).
 */

export type Invoice = {
  id: string;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  currency: string;
  status: "draft" | "sent" | "paid" | "void" | "waived";
  dueAt: string;
  paidAt: string | null;
  paidMinor: number | null;
  method: string | null;
  reference: string | null;
  daysOverdue: number;
  dunning: number;
};

export type DunningRow = {
  invoiceId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  amountMinor: number;
  currency: string;
  dueAt: string;
  daysOverdue: number;
  attempts: number;
  lastAttemptAt: string | null;
};

export type MrrSummary = {
  mrrMinor: number;
  active: number;
  trial: number;
  pastDue: number;
  suspended: number;
  trialsEnding7d: number;
  collected30dMinor: number;
  outstandingMinor: number;
  overdueInvoices: number;
  invoicesThisMonth: number;
};

export const PAYMENT_METHODS = ["cash", "bank", "jazzcash", "card", "waived"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Invoice kis haal mein hai — UI ka saaf rang. */
export function invoiceTone(status: string, daysOverdue: number): "paid" | "overdue" | "open" | "void" | "waived" {
  if (status === "paid") return "paid";
  if (status === "void") return "void";
  if (status === "waived") return "waived";
  if (daysOverdue > 0) return "overdue";
  return "open";
}

/** Kitna din baqi / kitna din late — seedha jumla. */
export function dueLabel(daysOverdue: number, status: string): string {
  if (status === "paid") return "";
  if (status === "void" || status === "waived") return "";
  if (daysOverdue > 0) return `${daysOverdue} din late`;
  return "";
}

/** Dunning ka agla qadam — 3 koshishon ke baad call, warna WhatsApp. */
export function nextDunningStep(attempts: number): "whatsapp" | "call" {
  return attempts >= 2 ? "call" : "whatsapp";
}

export async function loadInvoices(tenantId: string): Promise<Invoice[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subscription_invoice_list", {
    p: { tenant_id: tenantId, limit: 50 },
  });

  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    periodStart: row.period_start as string,
    periodEnd: row.period_end as string,
    amountMinor: Number(row.amount_minor ?? 0),
    currency: (row.currency as string | null) ?? "PKR",
    status: (row.status as Invoice["status"]) ?? "sent",
    dueAt: row.due_at as string,
    paidAt: (row.paid_at as string | null) ?? null,
    paidMinor: row.paid_minor === null || row.paid_minor === undefined ? null : Number(row.paid_minor),
    method: (row.method as string | null) ?? null,
    reference: (row.reference as string | null) ?? null,
    daysOverdue: Number(row.days_overdue ?? 0),
    dunning: Number(row.dunning ?? 0),
  }));
}

export async function generateInvoice(input: {
  tenantId: string;
  periodStart?: string | null;
  dueDays?: number;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subscription_invoice_generate", {
    p: {
      tenant_id: input.tenantId,
      period_start: input.periodStart ?? "",
      due_days: input.dueDays ?? 7,
    },
  });

  if (error || !data) {
    const message = (error?.message ?? "").toLowerCase();
    return {
      ok: false,
      error: message.includes("qeemat 0") ? "free_plan" : message.includes("plan nahi") ? "no_plan" : "generate_failed",
    };
  }

  return { ok: true, id: (data as { id: string }).id };
}

export async function payInvoice(input: {
  tenantId: string;
  invoiceId: string;
  method: PaymentMethod;
  reference?: string | null;
}): Promise<{ ok: boolean; status?: string; alreadyPaid?: boolean; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subscription_invoice_pay", {
    p: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      method: input.method,
      reference: input.reference ?? "",
    },
  });

  if (error || !data) {
    const message = (error?.message ?? "").toLowerCase();
    return { ok: false, error: message.includes("void") ? "void" : "pay_failed" };
  }

  const row = data as { status?: string; already_paid?: boolean };
  return { ok: true, status: row.status ?? "paid", alreadyPaid: Boolean(row.already_paid) };
}

export async function loadDunningQueue(tenantId?: string | null): Promise<DunningRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("dunning_queue", {
    p: { tenant_id: tenantId ?? "", limit: 100 },
  });

  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    invoiceId: row.invoice_id as string,
    tenantId: row.tenant_id as string,
    tenantName: row.tenant_name as string,
    tenantSlug: row.tenant_slug as string,
    amountMinor: Number(row.amount_minor ?? 0),
    currency: (row.currency as string | null) ?? "PKR",
    dueAt: row.due_at as string,
    daysOverdue: Number(row.days_overdue ?? 0),
    attempts: Number(row.attempts ?? 0),
    lastAttemptAt: (row.last_attempt_at as string | null) ?? null,
  }));
}

export async function logDunning(input: {
  tenantId: string;
  invoiceId: string;
  channel: "whatsapp" | "email" | "call" | "sms";
  outcome?: "sent" | "no_answer" | "promised" | "wrong_number";
  note?: string | null;
}): Promise<{ ok: boolean; attempts?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("dunning_log", {
    p: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      channel: input.channel,
      outcome: input.outcome ?? "sent",
      note: input.note ?? "",
    },
  });

  if (error || !data) return { ok: false };
  return { ok: true, attempts: Number((data as { attempts?: number }).attempts ?? 0) };
}

export async function loadMrrSummary(): Promise<MrrSummary> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("mrr_summary", {});

  if (error || !data) {
    return {
      mrrMinor: 0,
      active: 0,
      trial: 0,
      pastDue: 0,
      suspended: 0,
      trialsEnding7d: 0,
      collected30dMinor: 0,
      outstandingMinor: 0,
      overdueInvoices: 0,
      invoicesThisMonth: 0,
    };
  }

  const row = data as Record<string, unknown>;
  return {
    mrrMinor: Number(row.mrr_minor ?? 0),
    active: Number(row.active ?? 0),
    trial: Number(row.trial ?? 0),
    pastDue: Number(row.past_due ?? 0),
    suspended: Number(row.suspended ?? 0),
    trialsEnding7d: Number(row.trials_ending_7d ?? 0),
    collected30dMinor: Number(row.collected_30d_minor ?? 0),
    outstandingMinor: Number(row.outstanding_minor ?? 0),
    overdueInvoices: Number(row.overdue_invoices ?? 0),
    invoicesThisMonth: Number(row.invoices_this_month ?? 0),
  };
}

import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import { mapCreditNoteError, parseCreditNotes, type CreditNote } from "@/lib/payables/credit-notes";
import { mapRecurringError, parseRecurringList, type RecurringExpense } from "@/lib/expenses/recurring";

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };

/* ---------------- credit notes ---------------- */

export async function loadCreditNotes(tenantId: string, branchId: string | null): Promise<CreditNote[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payable_credit_note_list", {
    p: { tenant_id: tenantId, branch_id: branchId, limit: 100 },
  });

  if (error) {
    logError("credit_notes.list_failed", { error: error.message });
    return [];
  }

  return parseCreditNotes(data);
}

export async function saveCreditNote(input: {
  tenantId: string;
  billId: string;
  noteNumber: string;
  noteDate: string;
  amountMinor: number;
  reason?: string | null;
  createdBy?: string | null;
}): Promise<SaveResult & { dueMinor?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("payable_credit_note_save", {
    p: {
      tenant_id: input.tenantId,
      bill_id: input.billId,
      note_number: input.noteNumber,
      note_date: input.noteDate,
      amount_minor: input.amountMinor,
      reason: input.reason ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("credit_notes.save_failed", { error: error.message });
    return { ok: false, error: mapCreditNoteError(error.message) };
  }

  const row = data as { note_id?: string; due_minor?: number } | null;
  return { ok: true, id: String(row?.note_id ?? ""), dueMinor: Number(row?.due_minor ?? 0) };
}

export async function voidCreditNote(input: {
  tenantId: string;
  noteId: string;
  reason: string;
  voidedBy?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("payable_credit_note_void", {
    p: {
      tenant_id: input.tenantId,
      note_id: input.noteId,
      reason: input.reason,
      voided_by: input.voidedBy ?? null,
    },
  });

  if (error) {
    logError("credit_notes.void_failed", { error: error.message });
    return { ok: false, error: mapCreditNoteError(error.message) };
  }

  return { ok: true };
}

/* ---------------- recurring expenses ---------------- */

export async function loadRecurring(tenantId: string, branchId: string | null): Promise<RecurringExpense[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("recurring_expense_list", {
    p: { tenant_id: tenantId, branch_id: branchId },
  });

  if (error) {
    logError("recurring.list_failed", { error: error.message });
    return [];
  }

  return parseRecurringList(data);
}

export async function saveRecurring(input: {
  tenantId: string;
  branchId: string;
  id?: string | null;
  name: string;
  category: string;
  amountMinor: number;
  paidVia: string;
  dayOfMonth: number;
  vendor?: string | null;
  note?: string | null;
  createdBy?: string | null;
}): Promise<SaveResult & { nextRunOn?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("recurring_expense_save", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      id: input.id ?? null,
      name: input.name,
      category: input.category,
      amount_minor: input.amountMinor,
      paid_via: input.paidVia,
      day_of_month: input.dayOfMonth,
      vendor: input.vendor ?? null,
      note: input.note ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("recurring.save_failed", { error: error.message });
    return { ok: false, error: mapRecurringError(error.message) };
  }

  const row = data as { id?: string; next_run_on?: string } | null;
  return { ok: true, id: String(row?.id ?? ""), nextRunOn: row?.next_run_on };
}

export async function toggleRecurring(input: {
  tenantId: string;
  id: string;
}): Promise<{ ok: boolean; isActive?: boolean; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("recurring_expense_toggle", {
    p: { tenant_id: input.tenantId, id: input.id },
  });

  if (error) {
    logError("recurring.toggle_failed", { error: error.message });
    return { ok: false, error: mapRecurringError(error.message) };
  }

  const row = data as { is_active?: boolean } | null;
  return { ok: true, isActive: Boolean(row?.is_active) };
}

export async function runRecurring(input: {
  tenantId: string;
  branchId: string | null;
  asOf?: string | null;
  createdBy?: string | null;
}): Promise<{ ok: boolean; posted: number; skipped: number; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("recurring_expense_run", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      as_of: input.asOf ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("recurring.run_failed", { error: error.message });
    return { ok: false, posted: 0, skipped: 0, error: mapRecurringError(error.message) };
  }

  const row = data as { posted?: number; skipped?: number } | null;
  return { ok: true, posted: Number(row?.posted ?? 0), skipped: Number(row?.skipped ?? 0) };
}

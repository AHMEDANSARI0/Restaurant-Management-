import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import {
  mapPettyError,
  parseBox,
  parseEntries,
  type PettyBox,
  type PettyEntry,
} from "@/lib/accounting/petty-cash";
import {
  DEFAULT_FISCAL,
  mapFiscalError,
  parseConfig,
  parseInvoices,
  type FiscalConfig,
  type FiscalInvoice,
} from "@/lib/accounting/fiscal";

/* ---------------- petty cash ---------------- */

export async function loadPettyBoxes(tenantId: string, branchId: string): Promise<PettyBox[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("petty_cash_boxes")
    .select("id, name, float_minor, is_active")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .order("created_at", { ascending: true });

  if (error) {
    logError("petty.boxes_failed", { error: error.message });
    return [];
  }

  const boxes = (data ?? []).map((row) => parseBox(row as Record<string, unknown>));

  const balances = await Promise.all(
    boxes.map(async (box) => {
      const { data: balance } = await admin.rpc("petty_cash_balance", { p_box: box.id });
      return { id: box.id, balance: Number(balance ?? box.floatMinor) };
    }),
  );

  const map = new Map(balances.map((row) => [row.id, row.balance]));

  return boxes.map((box) => ({ ...box, balanceMinor: map.get(box.id) ?? box.floatMinor }));
}

export async function loadPettyEntries(tenantId: string, boxId: string | null): Promise<PettyEntry[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("petty_cash_list", {
    p: { tenant_id: tenantId, box_id: boxId, limit: 100 },
  });

  if (error) {
    logError("petty.entries_failed", { error: error.message });
    return [];
  }

  return parseEntries(data);
}

export async function savePettyBox(input: {
  tenantId: string;
  branchId: string;
  id?: string | null;
  name: string;
  floatMinor: number;
  createdBy?: string | null;
}): Promise<{ ok: true; id: string; balanceMinor: number } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("petty_cash_box_save", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      id: input.id ?? null,
      name: input.name,
      float_minor: input.floatMinor,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("petty.box_save_failed", { error: error.message });
    return { ok: false, error: mapPettyError(error.message) };
  }

  const row = data as { id?: string; balance_minor?: number } | null;
  return { ok: true, id: String(row?.id ?? ""), balanceMinor: Number(row?.balance_minor ?? 0) };
}

export async function spendPetty(input: {
  tenantId: string;
  boxId: string;
  amountMinor: number;
  category: string;
  reason: string;
  occurredOn: string;
  createdBy?: string | null;
}): Promise<{ ok: true; balanceMinor: number; expenseId?: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("petty_cash_spend", {
    p: {
      tenant_id: input.tenantId,
      box_id: input.boxId,
      amount_minor: input.amountMinor,
      category: input.category,
      reason: input.reason,
      occurred_on: input.occurredOn,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("petty.spend_failed", { error: error.message });
    return { ok: false, error: mapPettyError(error.message) };
  }

  const row = data as { balance_minor?: number; expense_id?: string } | null;
  return { ok: true, balanceMinor: Number(row?.balance_minor ?? 0), expenseId: row?.expense_id };
}

export async function topupPetty(input: {
  tenantId: string;
  boxId: string;
  amountMinor: number;
  reason: string;
  occurredOn: string;
  createdBy?: string | null;
}): Promise<{ ok: true; balanceMinor: number } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("petty_cash_topup", {
    p: {
      tenant_id: input.tenantId,
      box_id: input.boxId,
      amount_minor: input.amountMinor,
      reason: input.reason,
      occurred_on: input.occurredOn,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) {
    logError("petty.topup_failed", { error: error.message });
    return { ok: false, error: mapPettyError(error.message) };
  }

  const row = data as { balance_minor?: number } | null;
  return { ok: true, balanceMinor: Number(row?.balance_minor ?? 0) };
}

/* ---------------- fiscal ---------------- */

export async function loadFiscalConfig(tenantId: string): Promise<FiscalConfig> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fiscal_config", { p_tenant: tenantId });
  if (error) return { ...DEFAULT_FISCAL };

  return parseConfig(data as Record<string, unknown> | null);
}

export async function saveFiscalConfig(tenantId: string, config: FiscalConfig): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const rows = [
    { key: "fiscal_invoice_enabled", value: config.enabled },
    { key: "fiscal_invoice_prefix", value: config.prefix.trim().toUpperCase() },
    { key: "fiscal_year_start_month", value: config.yearStartMonth },
    { key: "fiscal_seller_ntn", value: config.sellerNtn.trim() },
    { key: "fiscal_seller_strn", value: config.sellerStrn.trim() },
  ].map((row) => ({
    tenant_id: tenantId,
    scope: "tenant",
    scope_id: "",
    key: row.key,
    value: row.value,
  }));

  const { error } = await admin.from("settings").upsert(rows, { onConflict: "tenant_id,scope,scope_id,key" });

  if (error) {
    logError("fiscal.config_save_failed", { error: error.message });
    return { ok: false, error: "failed" };
  }

  return { ok: true };
}

export async function loadFiscalInvoices(tenantId: string, branchId: string | null): Promise<FiscalInvoice[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fiscal_invoice_list", {
    p: { tenant_id: tenantId, branch_id: branchId, limit: 100 },
  });

  if (error) {
    logError("fiscal.list_failed", { error: error.message });
    return [];
  }

  return parseInvoices(data);
}

export async function issueFiscalInvoice(input: {
  tenantId: string;
  orderId: string;
  createdBy?: string | null;
}): Promise<
  { ok: true; invoiceId: string; invoiceNumber: string; idempotent: boolean } | { ok: false; error: string }
> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fiscal_issue_invoice", {
    p: { tenant_id: input.tenantId, order_id: input.orderId, created_by: input.createdBy ?? null },
  });

  if (error) {
    logError("fiscal.issue_failed", { error: error.message });
    return { ok: false, error: mapFiscalError(error.message) };
  }

  const row = data as { invoice_id?: string; invoice_number?: string; idempotent?: boolean } | null;

  return {
    ok: true,
    invoiceId: String(row?.invoice_id ?? ""),
    invoiceNumber: String(row?.invoice_number ?? ""),
    idempotent: Boolean(row?.idempotent),
  };
}

export async function markFiscalSubmitted(input: {
  tenantId: string;
  invoiceId: string;
  status: string;
  reference?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("fiscal_mark_submitted", {
    p: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      status: input.status,
      reference: input.reference ?? null,
    },
  });

  if (error) {
    logError("fiscal.mark_failed", { error: error.message });
    return { ok: false, error: mapFiscalError(error.message) };
  }

  return { ok: true };
}

export async function loadFbrPayload(invoiceId: string): Promise<Record<string, unknown> | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fiscal_fbr_payload", { p_invoice: invoiceId });
  if (error) return null;
  return (data as Record<string, unknown>) ?? null;
}

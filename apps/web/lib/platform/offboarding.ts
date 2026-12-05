import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 47.5 — paisa wapas (credit note), apna data (export), account band (offboard).
 *
 * Sach: gateway nahi hai, is liye refund = **credit note** (record). Platform admin
 * likhta hai ke kitna paisa wapas hua ya maaf hua — koi automatic transfer nahi.
 * Export owner ka apna data JSON mein deta hai. Offboard do mode: anonymise ya wipe
 * (wipe mein bhi orders/invoices rehte hain — financial record).
 */

export type CreditNote = {
  id: string;
  tenantId: string;
  invoiceId: string | null;
  amountMinor: number;
  kind: "refund" | "discount" | "goodwill";
  reason: string;
  method: string | null;
  createdAt: string;
};

export type OffboardMode = "anonymise" | "wipe";

export const CREDIT_KINDS: CreditNote["kind"][] = ["refund", "discount", "goodwill"];

/** Kitna paisa wapas ho chuka (list se jama karke). */
export function creditTotal(notes: Pick<CreditNote, "amountMinor">[]): number {
  return notes.reduce((sum, note) => sum + note.amountMinor, 0);
}

/** Credit note ki wajah se invoice kitna "maaf" ho gaya. */
export function netInvoiceMinor(amountMinor: number, notes: Pick<CreditNote, "amountMinor">[]): number {
  return Math.max(0, amountMinor - creditTotal(notes));
}

/** Offboard ki qism ka label — UI yehi lafz dikhata hai. */
export const OFFBOARD_MODES: { mode: OffboardMode; label: string; hint: string }[] = [
  {
    mode: "anonymise",
    label: "Sirf band karein",
    hint: "Staff ke naam/phone hat jate hain, poora record rehta hai",
  },
  {
    mode: "wipe",
    label: "Data mita dein",
    hint: "Menu, tables, customers, tickets delete — orders aur invoices rehte hain",
  },
];

export async function loadCreditNotes(tenantId?: string): Promise<CreditNote[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("credit_note_list", { p: { tenant_id: tenantId ?? "" } });
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    tenantId: row.tenant_id as string,
    invoiceId: (row.invoice_id as string | null) ?? null,
    amountMinor: Number(row.amount_minor ?? 0),
    kind: (row.kind as CreditNote["kind"]) ?? "refund",
    reason: (row.reason as string) ?? "",
    method: (row.method as string | null) ?? null,
    createdAt: row.created_at as string,
  }));
}

export async function createCreditNote(input: {
  tenantId: string;
  invoiceId?: string | null;
  amountMinor: number;
  kind: CreditNote["kind"];
  reason: string;
  method?: string | null;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("credit_note_create", {
    p: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId ?? "",
      amount_minor: input.amountMinor,
      kind: input.kind,
      reason: input.reason.trim().slice(0, 300),
      method: input.method ?? "",
    },
  });

  if (error) {
    const message = (error?.message ?? "").toLowerCase();
    if (message.includes("invoice ki raqam")) return { ok: false, error: "too_much" };
    if (message.includes("raqam")) return { ok: false, error: "bad_amount" };
    return { ok: false, error: "create_failed" };
  }

  const row = data as Record<string, unknown> | null;
  return { ok: true, id: (row?.id as string) ?? undefined };
}

export async function exportTenant(tenantId: string): Promise<Record<string, unknown> | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("tenant_export", { p: { tenant_id: tenantId } });
  if (error || !data) return null;
  return data as Record<string, unknown>;
}

export async function offboardTenant(input: {
  tenantId: string;
  mode: OffboardMode;
  reason: string;
  confirmSlug?: string;
}): Promise<{ ok: boolean; deleted?: boolean; error?: string; ordersKept?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("tenant_offboard", {
    p: {
      tenant_id: input.tenantId,
      mode: input.mode,
      reason: input.reason.trim().slice(0, 300),
      confirm_slug: input.confirmSlug ?? "",
    },
  });

  if (error) {
    const message = (error?.message ?? "").toLowerCase();
    if (message.includes("slug")) return { ok: false, error: "slug_mismatch" };
    if (message.includes("wajah")) return { ok: false, error: "reason_required" };
    return { ok: false, error: "offboard_failed" };
  }

  const row = data as Record<string, unknown> | null;
  return { ok: true, deleted: Boolean(row?.deleted), ordersKept: Number(row?.orders_kept ?? 0) };
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope } from "@/lib/reports/access";
import { issueFiscalInvoice, markFiscalSubmitted, saveFiscalConfig } from "@/lib/accounting/extra-data";
import { validateFiscalConfig, type FiscalConfig } from "@/lib/accounting/fiscal";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/fiscal-invoices";

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function saveFiscalConfigAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const config: FiscalConfig = {
    enabled: formData.get("enabled") === "on" || formData.get("enabled") === "true",
    prefix: String(formData.get("prefix") ?? "INV").trim().slice(0, 8),
    yearStartMonth: Math.trunc(Number(formData.get("yearStartMonth") ?? 7)),
    sellerNtn: String(formData.get("sellerNtn") ?? "").trim().slice(0, 20),
    sellerStrn: String(formData.get("sellerStrn") ?? "").trim().slice(0, 20),
  };

  const problem = validateFiscalConfig(config);
  if (problem) redirect(back({ error: problem }));

  const result = await saveFiscalConfig(scope.tenantId, config);
  if (!result.ok) redirect(back({ error: result.error ?? "failed" }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "fiscal.config_saved",
    entityType: "settings",
    after: { ...config },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "config_saved" }));
}

export async function issueInvoiceAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const orderId = String(formData.get("orderId") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) redirect(back({ error: "order" }));

  const result = await issueFiscalInvoice({
    tenantId: scope.tenantId,
    orderId,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) {
    logError("fiscal.issue_action_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  if (!result.idempotent) {
    await writeAudit({
      tenantId: scope.tenantId,
      actorId: actor?.profileId ?? null,
      action: "fiscal.invoice_issued",
      entityType: "fiscal_invoice",
      entityId: result.invoiceId,
      after: { invoiceNumber: result.invoiceNumber, orderId },
    });
  }

  revalidatePath(BASE);
  redirect(back({ ok: result.idempotent ? "already" : "issued", number: result.invoiceNumber }));
}

export async function markSubmittedAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  const status = String(formData.get("status") ?? "submitted");
  const reference = String(formData.get("reference") ?? "").trim().slice(0, 60);

  if (!invoiceId) redirect(back({ error: "missing" }));

  const result = await markFiscalSubmitted({
    tenantId: scope.tenantId,
    invoiceId,
    status,
    reference: reference || null,
  });

  if (!result.ok) redirect(back({ error: result.error ?? "failed" }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "fiscal.fbr_marked",
    entityType: "fiscal_invoice",
    entityId: invoiceId,
    after: { status, reference },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "fbr_saved" }));
}

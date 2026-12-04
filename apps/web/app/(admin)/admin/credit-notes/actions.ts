"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toMinor } from "@restaurant/money";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { saveCreditNote, voidCreditNote } from "@/lib/accounting/credits-data";
import { validateCreditNote } from "@/lib/payables/credit-notes";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/credit-notes";

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function saveCreditNoteAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const billId = String(formData.get("billId") ?? "").trim();
  const noteNumber = String(formData.get("noteNumber") ?? "").trim().slice(0, 60);
  const noteDate = String(formData.get("noteDate") ?? "").trim() || todayISO();
  const amount = Number(formData.get("amount") ?? 0);
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
  const dueMinor = Number(formData.get("dueMinor") ?? 0);

  if (!billId) redirect(back({ error: "bill" }));

  const amountMinor = Number.isFinite(amount) ? Math.round(toMinor(amount, 2)) : 0;

  const problem = validateCreditNote({
    amountMinor,
    dueMinor,
    noteNumber,
    noteDate,
    today: todayISO(),
  });

  if (problem) redirect(back({ error: problem }));

  const result = await saveCreditNote({
    tenantId: scope.tenantId,
    billId,
    noteNumber,
    noteDate,
    amountMinor,
    reason: reason || null,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) {
    logError("credit_notes.action_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "credit_note.created",
    entityType: "supplier_credit_note",
    entityId: result.id,
    after: { billId, noteNumber, amountMinor, reason },
  });

  revalidatePath(BASE);
  revalidatePath("/admin/payables");
  redirect(back({ ok: "saved" }));
}

export async function voidCreditNoteAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const noteId = String(formData.get("noteId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);

  if (!noteId) redirect(back({ error: "missing" }));
  if (reason.length < 3) redirect(back({ error: "reason" }));

  const result = await voidCreditNote({
    tenantId: scope.tenantId,
    noteId,
    reason,
    voidedBy: actor?.profileId ?? null,
  });

  if (!result.ok) redirect(back({ error: result.error ?? "failed" }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "credit_note.voided",
    entityType: "supplier_credit_note",
    entityId: noteId,
    after: { reason },
  });

  revalidatePath(BASE);
  revalidatePath("/admin/payables");
  redirect(back({ ok: "voided" }));
}

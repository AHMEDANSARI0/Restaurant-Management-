"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toMinor } from "@restaurant/money";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope } from "@/lib/reports/access";
import { runRecurring, saveRecurring, toggleRecurring } from "@/lib/accounting/credits-data";
import { validateRecurring } from "@/lib/expenses/recurring";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/recurring-expenses";

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function saveRecurringAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const category = String(formData.get("category") ?? "other");
  const paidVia = String(formData.get("paidVia") ?? "cash");
  const dayOfMonth = Math.trunc(Number(formData.get("dayOfMonth") ?? 1));
  const amount = Number(formData.get("amount") ?? 0);
  const vendor = String(formData.get("vendor") ?? "").trim().slice(0, 120);
  const amountMinor = Number.isFinite(amount) ? Math.round(toMinor(amount, 2)) : 0;

  const problem = validateRecurring({ name, category, amountMinor, paidVia, dayOfMonth });
  if (problem) redirect(back({ error: problem }));

  const result = await saveRecurring({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    name,
    category,
    amountMinor,
    paidVia,
    dayOfMonth,
    vendor: vendor || null,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) {
    logError("recurring.action_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "recurring.created",
    entityType: "recurring_expense",
    entityId: result.id,
    after: { name, category, amountMinor, dayOfMonth, nextRunOn: result.nextRunOn },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "saved" }));
}

export async function toggleRecurringAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = String(formData.get("id") ?? "").trim();
  if (!id) redirect(back({ error: "missing" }));

  const result = await toggleRecurring({ tenantId: scope.tenantId, id });
  if (!result.ok) redirect(back({ error: result.error ?? "failed" }));

  revalidatePath(BASE);
  redirect(back({ ok: result.isActive ? "resumed" : "paused" }));
}

export async function runRecurringAction(): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const result = await runRecurring({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) redirect(back({ error: result.error ?? "failed" }));

  if (result.posted > 0) {
    await writeAudit({
      tenantId: scope.tenantId,
      actorId: actor?.profileId ?? null,
      action: "recurring.posted",
      entityType: "recurring_expense",
      after: { posted: result.posted, skipped: result.skipped },
    });
  }

  revalidatePath(BASE);
  revalidatePath("/admin/expenses");

  redirect(back({ ok: result.posted > 0 ? "posted" : result.skipped > 0 ? "skipped" : "nothing" }));
}

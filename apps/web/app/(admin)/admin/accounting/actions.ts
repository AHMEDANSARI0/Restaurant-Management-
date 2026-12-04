"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resolveAdminScope } from "@/lib/reports/access";
import { todayISO } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { lockPeriod, unlockPeriod } from "@/lib/accounting/data";
import { validatePeriod } from "@/lib/accounting/ledger";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/accounting";

function text(formData: FormData, key: string, max = 200): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function lockPeriodAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const start = text(formData, "start", 10);
  const end = text(formData, "end", 10) || start;
  const note = text(formData, "note", 200);

  const problem = validatePeriod({ start, end, today: todayISO() });
  if (problem) redirect(back({ error: problem }));

  const result = await lockPeriod({
    tenantId: scope.tenantId,
    start,
    end,
    note: note || null,
  });

  if (!result.ok) {
    logError("accounting.lock_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  if (!result.idempotent) {
    await writeAudit({
      tenantId: scope.tenantId,
      action: "period.closed",
      entityType: "accounting_period",
      entityId: result.periodId,
      after: { start, end, note },
    });
  }

  revalidatePath(BASE);
  redirect(back({ ok: result.idempotent ? "already_closed" : "closed" }));
}

export async function unlockPeriodAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const periodId = text(formData, "periodId", 40);
  const reason = text(formData, "reason", 200);

  if (!periodId) redirect(back({ error: "missing" }));
  if (reason.length < 3) redirect(back({ error: "reason" }));

  const result = await unlockPeriod({ tenantId: scope.tenantId, periodId, reason });
  if (!result.ok) {
    logError("accounting.unlock_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "period.reopened",
    entityType: "accounting_period",
    entityId: periodId,
    after: { reason },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "reopened" }));
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toMinor } from "@restaurant/money";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { savePettyBox, spendPetty, topupPetty } from "@/lib/accounting/extra-data";
import { validateSpend, validateTopup } from "@/lib/accounting/petty-cash";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/petty-cash";

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function savePettyBoxAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const float = Number(formData.get("float") ?? 0);
  const floatMinor = Number.isFinite(float) ? Math.round(toMinor(float, 2)) : 0;

  if (name.length < 1) redirect(back({ error: "name" }));
  if (floatMinor < 0) redirect(back({ error: "float" }));

  const result = await savePettyBox({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    name,
    floatMinor,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) redirect(back({ error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "petty.box_saved",
    entityType: "petty_cash_box",
    entityId: result.id,
    after: { name, floatMinor },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "box_saved" }));
}

export async function spendPettyAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const boxId = String(formData.get("boxId") ?? "").trim();
  const amount = Number(formData.get("amount") ?? 0);
  const amountMinor = Number.isFinite(amount) ? Math.round(toMinor(amount, 2)) : 0;
  const category = String(formData.get("category") ?? "other");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);
  const occurredOn = String(formData.get("occurredOn") ?? "").trim() || todayISO();
  const balanceMinor = Number(formData.get("balanceMinor") ?? 0);

  if (!boxId) redirect(back({ error: "box" }));

  const problem = validateSpend({
    amountMinor,
    reason,
    balanceMinor: Number.isFinite(balanceMinor) ? balanceMinor : 0,
    occurredOn,
    today: todayISO(),
  });

  if (problem) redirect(back({ error: problem }));

  const result = await spendPetty({
    tenantId: scope.tenantId,
    boxId,
    amountMinor,
    category,
    reason,
    occurredOn,
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) {
    logError("petty.spend_action_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "petty.spent",
    entityType: "petty_cash_box",
    entityId: boxId,
    after: { amountMinor, category, reason, expenseId: result.expenseId },
  });

  revalidatePath(BASE);
  revalidatePath("/admin/expenses");
  redirect(back({ ok: "spent" }));
}

export async function topupPettyAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const boxId = String(formData.get("boxId") ?? "").trim();
  const amount = Number(formData.get("amount") ?? 0);
  const amountMinor = Number.isFinite(amount) ? Math.round(toMinor(amount, 2)) : 0;
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);

  if (!boxId) redirect(back({ error: "box" }));

  const problem = validateTopup({ amountMinor, reason });
  if (problem) redirect(back({ error: problem }));

  const result = await topupPetty({
    tenantId: scope.tenantId,
    boxId,
    amountMinor,
    reason,
    occurredOn: todayISO(),
    createdBy: actor?.profileId ?? null,
  });

  if (!result.ok) redirect(back({ error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor?.profileId ?? null,
    action: "petty.topped_up",
    entityType: "petty_cash_box",
    entityId: boxId,
    after: { amountMinor, reason },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "topped_up" }));
}

"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { chargeKhata, PAY_METHODS, payKhata, setKhataLimit, writeoffKhata, type PayMethod } from "@/lib/crm/khata";

const BASE = "/admin/khata";

function rupeesToMinor(raw: FormDataEntryValue | null): number {
  const value = Number(String(raw ?? "").replace(/[,\s]/g, ""));
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100);
}

/** 48.1 — limit set karna (aur khata band/khula karna). */
export async function setLimitAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerId = String(formData.get("customerId") ?? "");
  const back = String(formData.get("back") ?? BASE);
  const limit = Math.round(Number(String(formData.get("limit") ?? "0").replace(/[,\s]/g, "")) * 100);
  const dueDays = Number(formData.get("dueDays") ?? 15);
  const blocked = formData.get("blocked") === "on";

  if (!customerId || !Number.isFinite(limit) || limit < 0) redirect(`${BASE}?error=limit`);
  if (!Number.isFinite(dueDays) || dueDays < 0 || dueDays > 180) redirect(`${BASE}?error=days`);

  const result = await setKhataLimit({
    tenantId: scope.tenantId,
    customerId,
    creditLimitMinor: limit,
    dueDays,
    isBlocked: blocked,
  });
  if (!result.ok) redirect(`${BASE}?error=${result.error ?? "limit"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "khata.limit_set",
    entityType: "khata_account",
    entityId: customerId,
    after: { creditLimitMinor: limit, dueDays, isBlocked: blocked },
  });

  revalidatePath(BASE);
  revalidatePath(back);
  redirect(`${back}?saved=limit`);
}

/** 48.1 — udhaar likhna (jo POS se nahi aaya, haath se). */
export async function chargeAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerId = String(formData.get("customerId") ?? "");
  const back = String(formData.get("back") ?? BASE);
  const amount = rupeesToMinor(formData.get("amount"));
  const note = String(formData.get("note") ?? "").trim();

  if (!customerId || amount <= 0) redirect(`${back}?error=amount`);

  const result = await chargeKhata({ tenantId: scope.tenantId, customerId, amountMinor: amount, note: note || null });
  if (!result.ok) redirect(`${back}?error=${result.error ?? "charge"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "khata.charge",
    entityType: "khata_entry",
    entityId: customerId,
    after: { amountMinor: amount, note },
  });

  revalidatePath(BASE);
  revalidatePath(back);
  redirect(`${back}?saved=charge`);
}

/** 48.1 — paisa wasool (khata kam). */
export async function payAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerId = String(formData.get("customerId") ?? "");
  const back = String(formData.get("back") ?? BASE);
  const amount = rupeesToMinor(formData.get("amount"));
  const method = String(formData.get("method") ?? "cash") as PayMethod;
  const reference = String(formData.get("reference") ?? "").trim();

  if (!customerId || amount <= 0) redirect(`${back}?error=amount`);
  if (!PAY_METHODS.includes(method)) redirect(`${back}?error=method`);

  const result = await payKhata({
    tenantId: scope.tenantId,
    customerId,
    amountMinor: amount,
    method,
    reference: reference || null,
  });
  if (!result.ok) redirect(`${back}?error=${result.error ?? "pay"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "khata.payment",
    entityType: "khata_entry",
    entityId: customerId,
    after: { amountMinor: amount, method, reference },
  });

  revalidatePath(BASE);
  revalidatePath(back);
  redirect(`${back}?saved=pay`);
}

/** 48.1 — udhaar maaf karna (wajah lazmi). */
export async function writeoffAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerId = String(formData.get("customerId") ?? "");
  const back = String(formData.get("back") ?? BASE);
  const amount = rupeesToMinor(formData.get("amount"));
  const note = String(formData.get("note") ?? "").trim();

  if (!customerId || amount <= 0) redirect(`${back}?error=amount`);
  if (note.length < 3) redirect(`${back}?error=reason`);

  const result = await writeoffKhata({ tenantId: scope.tenantId, customerId, amountMinor: amount, note });
  if (!result.ok) redirect(`${back}?error=${result.error ?? "writeoff"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "khata.writeoff",
    entityType: "khata_entry",
    entityId: customerId,
    after: { amountMinor: amount, note },
  });

  revalidatePath(BASE);
  revalidatePath(back);
  redirect(`${back}?saved=writeoff`);
}

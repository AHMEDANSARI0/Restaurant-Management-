"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { payBill, saveBill, voidBill } from "@/lib/payables/data";
import { buyDateIssues, parseAmountMinor } from "@/lib/payables/payables";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/payables";

const METHODS = ["cash", "bank", "card", "wallet", "other"];

function text(formData: FormData, key: string, max = 200): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function back(params: Record<string, string>): string {
  const query = new URLSearchParams(params);
  return `${BASE}?${query.toString()}`;
}

export async function saveBillAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const supplierId = text(formData, "supplierId", 40);
  const billNumber = text(formData, "billNumber", 60);
  const billDate = text(formData, "billDate", 10);
  const dueDate = text(formData, "dueDate", 10) || billDate;
  const amountMinor = parseAmountMinor(text(formData, "amount", 24));
  const notes = text(formData, "notes", 300);

  if (!supplierId) redirect(back({ error: "supplier_missing" }));
  if (!billNumber) redirect(back({ error: "bill_number" }));
  if (amountMinor === null) redirect(back({ error: "amount" }));

  const dateIssue = buyDateIssues({ billDate, dueDate, todayISO: today() });
  if (dateIssue) redirect(back({ error: dateIssue }));

  const result = await saveBill({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    supplierId,
    billNumber,
    billDate,
    dueDate,
    amountMinor,
    notes: notes || null,
  });

  if (!result.ok) {
    logError("payables.save_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  if (!result.idempotent) {
    await writeAudit({
      tenantId: scope.tenantId,
      action: "payable.bill_created",
      entityType: "supplier_bill",
      entityId: result.billId,
      after: { billNumber, amountMinor, billDate, dueDate, supplierId },
    });
  }

  revalidatePath(BASE);
  redirect(back({ ok: result.idempotent ? "exists" : "bill_saved" }));
}

export async function payBillAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const billId = text(formData, "billId", 40);
  const clientPaymentId = text(formData, "clientPaymentId", 40);
  const amountMinor = parseAmountMinor(text(formData, "amount", 24));
  const rawMethod = text(formData, "method", 20);
  const method = METHODS.includes(rawMethod) ? rawMethod : "cash";
  const reference = text(formData, "reference", 80);

  if (!billId) redirect(back({ error: "bill_missing" }));
  if (amountMinor === null) redirect(back({ error: "amount" }));

  const result = await payBill({
    tenantId: scope.tenantId,
    billId,
    clientPaymentId: clientPaymentId || crypto.randomUUID(),
    amountMinor,
    methodCode: method,
    reference: reference || null,
  });

  if (!result.ok) {
    logError("payables.pay_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  if (!result.idempotent) {
    await writeAudit({
      tenantId: scope.tenantId,
      action: "payable.payment_recorded",
      entityType: "supplier_bill",
      entityId: billId,
      after: { amountMinor, method, dueMinor: result.dueMinor },
    });
  }

  revalidatePath(BASE);
  redirect(back({ ok: result.dueMinor === 0 ? "bill_paid" : "payment_saved" }));
}

export async function voidBillAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const billId = text(formData, "billId", 40);
  const reason = text(formData, "reason", 200);

  if (!billId) redirect(back({ error: "bill_missing" }));
  if (reason.length < 3) redirect(back({ error: "reason" }));

  const result = await voidBill({ tenantId: scope.tenantId, billId, reason });
  if (!result.ok) {
    logError("payables.void_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "payable.bill_voided",
    entityType: "supplier_bill",
    entityId: billId,
    after: { reason },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "bill_voided" }));
}

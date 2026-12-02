"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { isExpenseCategory } from "@/lib/expenses/constants";
import { isValidDate, parseAmountToMinor, todayISO } from "@/lib/expenses/format";

const createSchema = z.object({
  category: z.string().min(1).max(20),
  amount: z.string().min(1).max(24),
  spentOn: z.string().max(10).optional(),
  paidVia: z.enum(["cash", "bank", "wallet", "other"]),
  vendor: z.string().max(120).optional(),
  note: z.string().max(300).optional(),
});

/** Period ko URL se wapas le jate hain taake form ke baad wahi view khule. */
function backTo(result: string, period?: { from?: string; to?: string }): string {
  const params = new URLSearchParams({ ok: result });
  if (period?.from && isValidDate(period.from)) params.set("from", period.from);
  if (period?.to && isValidDate(period.to)) params.set("to", period.to);
  return `/admin/expenses?${params.toString()}`;
}

export async function createExpenseAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/expenses");

  const period = {
    from: String(formData.get("periodFrom") ?? ""),
    to: String(formData.get("periodTo") ?? ""),
  };

  const parsed = createSchema.safeParse({
    category: formData.get("category"),
    amount: formData.get("amount"),
    spentOn: formData.get("spentOn") ?? undefined,
    paidVia: formData.get("paidVia") ?? "cash",
    vendor: formData.get("vendor") ?? undefined,
    note: formData.get("note") ?? undefined,
  });

  if (!parsed.success) redirect("/admin/expenses?error=invalid");

  if (!isExpenseCategory(parsed.data.category)) redirect("/admin/expenses?error=invalid-category");

  const amountMinor = parseAmountToMinor(parsed.data.amount);
  if (amountMinor === null) redirect("/admin/expenses?error=invalid-amount");

  const spentOn = parsed.data.spentOn && isValidDate(parsed.data.spentOn) ? parsed.data.spentOn : todayISO();
  if (spentOn > todayISO(5 + 24)) redirect("/admin/expenses?error=future-date");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("expense_create", {
    p_payload: {
      branch_id: scope.branchId,
      category: parsed.data.category,
      amount_minor: amountMinor,
      spent_on: spentOn,
      paid_via: parsed.data.paidVia,
      vendor: parsed.data.vendor?.trim() ? parsed.data.vendor.trim() : null,
      note: parsed.data.note?.trim() ? parsed.data.note.trim() : null,
    },
  });

  if (error) {
    console.error("expense_create failed", error.message);
    redirect("/admin/expenses?error=create-failed");
  }

  const created = Array.isArray(data) ? (data[0] as { out_expense_id?: string } | undefined) : undefined;
  if (!created?.out_expense_id) redirect("/admin/expenses?error=create-failed");

  revalidatePath("/admin/expenses");
  revalidatePath("/admin/pnl");
  revalidatePath("/admin");
  redirect(backTo("created", period));
}

const voidSchema = z.object({
  expenseId: z.string().uuid(),
  reason: z.string().min(3).max(300),
});

export async function voidExpenseAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/expenses");

  const period = {
    from: String(formData.get("periodFrom") ?? ""),
    to: String(formData.get("periodTo") ?? ""),
  };

  const parsed = voidSchema.safeParse({
    expenseId: formData.get("expenseId"),
    reason: formData.get("reason") ?? "",
  });

  if (!parsed.success) redirect("/admin/expenses?error=void-invalid");

  const admin = createAdminClient();

  // Sirf apni tenant ka expense void ho — cross-tenant id par RPC fail karega
  const { data: row } = await admin
    .from("expenses")
    .select("id")
    .eq("id", parsed.data.expenseId)
    .eq("tenant_id", scope.tenantId)
    .maybeSingle();

  if (!row) redirect("/admin/expenses?error=not-found");

  const { error } = await admin.rpc("expense_void", {
    p_expense: parsed.data.expenseId,
    p_reason: parsed.data.reason.trim(),
  });

  if (error) {
    console.error("expense_void failed", error.message);
    redirect("/admin/expenses?error=void-failed");
  }

  revalidatePath("/admin/expenses");
  revalidatePath("/admin/pnl");
  revalidatePath("/admin");
  redirect(backTo("voided", period));
}

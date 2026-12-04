"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { toMinor } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { notifyDailySummary, notifyShiftClosed } from "@/lib/notifications/events";
import { buildOwnerMessage } from "@/lib/crm/format";
import { loadOwnerSummary } from "@/lib/crm/data";
import { getTr } from "@/lib/i18n/server";
import { resolveAdminScope } from "@/lib/reports/access";

const closeSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cashExpected: z.string().min(1),
  cashCounted: z.string().min(1),
  notes: z.string().max(300).optional(),
});

async function resolveTenant(): Promise<{
  tenantId: string;
  branchId: string;
  branchName: string;
  exponent: number;
} | null> {
  // Phase 13: branch switcher ki chuni hui branch (cookie se), pehli active nahi.
  const scope = await resolveAdminScope();
  if (!scope) return null;

  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from("tenants")
    .select("currency")
    .eq("id", scope.tenantId)
    .maybeSingle();

  const exponents: Record<string, number> = { PKR: 2, SAR: 2, AED: 2, USD: 2, GBP: 2, JPY: 0, KWD: 3 };
  const currency = (tenant?.currency as string | undefined) ?? "PKR";

  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    branchName: scope.branchName,
    exponent: exponents[currency] ?? 2,
  };
}

function parseMoney(raw: string, exponent: number): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  try {
    return toMinor(cleaned, exponent);
  } catch {
    return null;
  }
}

export async function closeBusinessDayAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/day-close?error=no-tenant");

  const parsed = closeSchema.safeParse({
    businessDate: formData.get("businessDate"),
    cashExpected: formData.get("cashExpected"),
    cashCounted: formData.get("cashCounted"),
    notes: formData.get("notes") || undefined,
  });

  if (!parsed.success) redirect("/admin/day-close?error=invalid-input");

  const expected = parseMoney(parsed.data.cashExpected, tenant.exponent);
  const counted = parseMoney(parsed.data.cashCounted, tenant.exponent);

  if (expected === null || counted === null) {
    redirect(`/admin/day-close?date=${parsed.data.businessDate}&error=invalid-amount`);
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("close_business_day", {
    p_tenant: tenant.tenantId,
    p_branch: tenant.branchId,
    p_date: parsed.data.businessDate,
    p_cash_counted_minor: counted,
    p_cash_expected_minor: expected,
    p_notes: parsed.data.notes ?? null,
  });

  if (error) {
    logError("admin.day_close.failed", { error: error.message });
    const alreadyClosed = error.message.includes("already closed");
    redirect(
      `/admin/day-close?date=${parsed.data.businessDate}&error=${alreadyClosed ? "already-closed" : "close-failed"}`,
    );
  }

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "day.closed",
    entityType: "day_close",
    entityId: String(data),
    after: {
      businessDate: parsed.data.businessDate,
      cashExpectedMinor: expected,
      cashCountedMinor: counted,
      varianceMinor: (counted ?? 0) - (expected ?? 0),
    },
  });

  // Phase 12: shift close + us din ka summary owner ko (best-effort)
  void (async () => {
    await notifyShiftClosed({
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      shiftId: String(data),
      shiftLabel: parsed.data.businessDate,
      varianceMinor: (counted ?? 0) - (expected ?? 0),
    });

    const summary = await loadOwnerSummary(tenant.branchId, parsed.data.businessDate);
    if (summary) {
      const tr = await getTr();
      await notifyDailySummary({
        tenantId: tenant.tenantId,
        branchId: tenant.branchId,
        summaryText: buildOwnerMessage(summary, tenant.branchName ?? "", tr),
        day: parsed.data.businessDate,
      });
    }
  })();

  revalidatePath("/admin/day-close");
  redirect(`/admin/day-close?date=${parsed.data.businessDate}&closed=1`);
}

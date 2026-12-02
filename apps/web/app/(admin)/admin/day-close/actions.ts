"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { toMinor } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const closeSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cashExpected: z.string().min(1),
  cashCounted: z.string().min(1),
  notes: z.string().max(300).optional(),
});

async function resolveTenant(): Promise<{ tenantId: string; branchId: string; exponent: number } | null> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) return null;

  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return null;

  const { data: branch } = await admin
    .from("branches")
    .select("id")
    .eq("tenant_id", tenant.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!branch) return null;

  const exponents: Record<string, number> = { PKR: 2, SAR: 2, AED: 2, USD: 2, GBP: 2, JPY: 0, KWD: 3 };

  return { tenantId: tenant.id, branchId: branch.id, exponent: exponents.PKR ?? 2 };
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

  revalidatePath("/admin/day-close");
  redirect(`/admin/day-close?date=${parsed.data.businessDate}&closed=1`);
}

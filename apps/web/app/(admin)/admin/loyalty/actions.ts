"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";

const configSchema = z.object({
  isEnabled: z.enum(["on", "off"]).default("off"),
  earnPointsPer100: z.coerce.number().int().min(0).max(100),
  pointValue: z.coerce.number().min(0).max(10000),
  minRedeemPoints: z.coerce.number().int().min(0).max(100000),
  silverSpend: z.coerce.number().min(0).max(100000000),
  goldSpend: z.coerce.number().min(0).max(100000000),
});

function toMinor(rupees: number): number {
  return Math.round(rupees * 100);
}

export async function saveLoyaltyConfigAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/loyalty");

  const parsed = configSchema.safeParse({
    isEnabled: formData.get("isEnabled") ?? "off",
    earnPointsPer100: formData.get("earnPointsPer100"),
    pointValue: formData.get("pointValue"),
    minRedeemPoints: formData.get("minRedeemPoints"),
    silverSpend: formData.get("silverSpend"),
    goldSpend: formData.get("goldSpend"),
  });

  if (!parsed.success) redirect("/admin/loyalty?error=invalid");

  if (parsed.data.goldSpend < parsed.data.silverSpend) {
    redirect("/admin/loyalty?error=invalid-tiers");
  }

  const admin = createAdminClient();
  const { error } = await admin.from("loyalty_configs").upsert(
    {
      tenant_id: scope.tenantId,
      is_enabled: parsed.data.isEnabled === "on",
      earn_points_per_100: parsed.data.earnPointsPer100,
      point_value_minor: toMinor(parsed.data.pointValue),
      min_redeem_points: parsed.data.minRedeemPoints,
      tier_silver_spend_minor: toMinor(parsed.data.silverSpend),
      tier_gold_spend_minor: toMinor(parsed.data.goldSpend),
    },
    { onConflict: "tenant_id" },
  );

  if (error) {
    console.error("loyalty config save failed", error.message);
    redirect("/admin/loyalty?error=save-failed");
  }

  revalidatePath("/admin/loyalty");
  revalidatePath("/admin/customers");
  redirect("/admin/loyalty?ok=saved");
}

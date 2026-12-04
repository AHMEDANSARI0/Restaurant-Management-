"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { moderateReview } from "@/lib/website/data";

export async function moderateReviewAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reviews");

  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!["approved", "hidden", "pending"].includes(status)) redirect("/admin/reviews?error=status");

  const result = await moderateReview({
    tenantId: scope.tenantId,
    id,
    status: status as "approved" | "hidden" | "pending",
    reply: String(formData.get("reply") ?? "").trim().slice(0, 600) || null,
    moderatedBy: null,
  });

  if (!result.ok) redirect("/admin/reviews?error=save");

  await writeAudit({
    tenantId: scope.tenantId,
    action: `review.${status}`,
    entityType: "item_review",
    entityId: id,
    after: { status },
  });

  revalidatePath("/admin/reviews");
  redirect("/admin/reviews?saved=1");
}

"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { handleInboxMessage } from "@/lib/website/data";

export async function handleInboxAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inbox");

  const status = String(formData.get("status") ?? "");
  if (!["new", "handled", "spam"].includes(status)) redirect("/admin/inbox?error=status");

  const result = await handleInboxMessage({
    tenantId: scope.tenantId,
    id: String(formData.get("id") ?? ""),
    status: status as "new" | "handled" | "spam",
    handledBy: null,
  });

  if (!result.ok) redirect("/admin/inbox?error=save");

  revalidatePath("/admin/inbox");
  redirect("/admin/inbox?saved=1");
}

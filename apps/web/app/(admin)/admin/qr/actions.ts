"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

export async function toggleOrderingAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/qr?error=no-tenant");

  const next = formData.get("next") === "true";

  const admin = createAdminClient();
  const { error } = await admin
    .from("branches")
    .update({ online_ordering_enabled: next })
    .eq("tenant_id", scope.tenantId)
    .eq("id", scope.branchId);

  if (error) {
    logError("admin.qr.toggle_failed", { error: error.message });
    redirect("/admin/qr?error=toggle-failed");
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: next ? "qr.ordering_enabled" : "qr.ordering_disabled",
    entityType: "branch",
    entityId: scope.branchId,
  });

  revalidatePath("/admin/qr");
  redirect(`/admin/qr?toggled=${next ? "on" : "off"}`);
}

export async function rotateTokenAction(): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/qr?error=no-tenant");

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("branches")
    .update({ public_token: crypto.randomUUID() })
    .eq("tenant_id", scope.tenantId)
    .eq("id", scope.branchId)
    .select("public_token")
    .maybeSingle();

  if (error || !data) {
    logError("admin.qr.rotate_failed", { error: error?.message ?? "no row" });
    redirect("/admin/qr?error=rotate-failed");
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "qr.token_rotated",
    entityType: "branch",
    entityId: scope.branchId,
  });

  revalidatePath("/admin/qr");
  redirect("/admin/qr?rotated=1");
}

export async function saveWelcomeAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/qr?error=no-tenant");

  const welcome = String(formData.get("welcome") ?? "").slice(0, 200);

  const admin = createAdminClient();
  const { error } = await admin
    .from("branches")
    .update({ public_welcome: welcome.trim() || null })
    .eq("tenant_id", scope.tenantId)
    .eq("id", scope.branchId);

  if (error) {
    logError("admin.qr.welcome_failed", { error: error.message });
    redirect("/admin/qr?error=welcome-failed");
  }

  revalidatePath("/admin/qr");
  redirect("/admin/qr?saved=1");
}

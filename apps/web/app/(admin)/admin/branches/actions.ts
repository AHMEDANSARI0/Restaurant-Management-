"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";
import { BRANCH_COOKIE } from "@/lib/branches/scope";
import { assignBranchMembers, createBranch, updateBranch } from "@/lib/branches/data";
import { branchAssignSchema, branchInputSchema } from "@restaurant/validators";

async function currentTenant(): Promise<{ id: string; slug: string } | null> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) return null;

  const admin = createAdminClient();
  const { data } = await admin.from("tenants").select("id, slug").eq("slug", slug).maybeSingle();
  return data ? { id: data.id as string, slug: data.slug as string } : null;
}

/** Switcher ka shortcut — management page ke bahar se bhi chalta hai. */
export async function switchBranchAction(formData: FormData): Promise<void> {
  const branchId = String(formData.get("branch") ?? "").trim();
  const tenant = await currentTenant();
  if (!tenant || !branchId || !/^[0-9a-fA-F-]{36}$/.test(branchId)) {
    redirect("/admin/branches?error=invalid-branch");
  }

  const admin = createAdminClient();
  const { data: branch } = await admin
    .from("branches")
    .select("id, is_active")
    .eq("id", branchId)
    .eq("tenant_id", tenant!.id)
    .maybeSingle();

  if (!branch || !branch.is_active) redirect("/admin/branches?error=invalid-branch");

  (await cookies()).set(BRANCH_COOKIE, branchId, {
    path: "/",
    httpOnly: false,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === "production",
  });

  revalidatePath("/admin");
  redirect("/admin");
}

export async function createBranchAction(formData: FormData): Promise<void> {
  const tenant = await currentTenant();
  if (!tenant) redirect("/admin/branches?error=no-tenant");

  const parsed = branchInputSchema.safeParse({
    name: formData.get("name"),
    code: formData.get("code") ?? undefined,
    city: formData.get("city") ?? undefined,
    phone: formData.get("phone") ?? undefined,
  });
  if (!parsed.success) redirect("/admin/branches?error=invalid");

  const result = await createBranch(tenant!.id, parsed.data);
  if (!result.ok) {
    redirect(`/admin/branches?error=${encodeURIComponent(result.error.slice(0, 120))}`);
  }

  await writeAudit({
    tenantId: tenant!.id,
    action: "branch.create",
    entityType: "branch",
    entityId: result.branchId,
    after: { name: parsed.data.name, code: result.code },
  });

  revalidatePath("/admin/branches");
  revalidatePath("/admin");
  redirect("/admin/branches?saved=created");
}

export async function updateBranchAction(formData: FormData): Promise<void> {
  const tenant = await currentTenant();
  if (!tenant) redirect("/admin/branches?error=no-tenant");

  const branchId = String(formData.get("branchId") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(branchId)) redirect("/admin/branches?error=invalid");

  const parsed = branchInputSchema.safeParse({
    name: formData.get("name"),
    code: formData.get("code") ?? undefined,
    city: formData.get("city") ?? undefined,
    phone: formData.get("phone") ?? undefined,
  });
  if (!parsed.success) redirect("/admin/branches?error=invalid");

  const rawActive = formData.get("isActive");
  const result = await updateBranch(tenant!.id, branchId, {
    ...parsed.data,
    isActive: rawActive === null ? undefined : rawActive === "on" || rawActive === "true",
  });

  if (!result.ok) {
    redirect(`/admin/branches?error=${encodeURIComponent(result.error.slice(0, 120))}`);
  }

  await writeAudit({
    tenantId: tenant!.id,
    action: "branch.update",
    entityType: "branch",
    entityId: branchId,
    after: { name: parsed.data.name, code: result.code },
  });

  revalidatePath("/admin/branches");
  revalidatePath("/admin");
  redirect("/admin/branches?saved=updated");
}

export async function assignMembersAction(formData: FormData): Promise<void> {
  const tenant = await currentTenant();
  if (!tenant) redirect("/admin/branches?error=no-tenant");

  const parsed = branchAssignSchema.safeParse({
    branchId: formData.get("branchId"),
    profileIds: formData.getAll("profileIds").map((value) => String(value)),
  });
  if (!parsed.success) redirect("/admin/branches?error=invalid");

  const result = await assignBranchMembers(tenant!.id, parsed.data.branchId, parsed.data.profileIds);
  if (!result.ok) {
    redirect(`/admin/branches?error=${encodeURIComponent(result.error.slice(0, 120))}`);
  }

  await writeAudit({
    tenantId: tenant!.id,
    action: "branch.members",
    entityType: "branch",
    entityId: parsed.data.branchId,
    after: { members: result.count },
  });

  revalidatePath("/admin/branches");
  redirect("/admin/branches?saved=members");
}

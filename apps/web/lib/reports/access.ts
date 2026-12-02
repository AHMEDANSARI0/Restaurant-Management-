import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANCH_COOKIE, pickActiveBranch, type BranchOption } from "@/lib/branches/scope";
import { listBranchOptions } from "@/lib/branches/data";

export type AdminScope = {
  tenantId: string;
  tenantName: string;
  /** Kaam wali branch (cookie se, warna pehli active branch). */
  branchId: string;
  branchName: string;
  /** Is user ko jo branches dikh sakti hain (switcher isi se banta hai). */
  branches: BranchOption[];
  activeBranch: BranchOption | null;
};

/**
 * Phase 13: pehle ye function sirf pehli active branch uthata tha. Ab:
 *   - tenant ke saare branches load hote hain (branch_list se: code/city/is_active)
 *   - cookie `branch` (id ya code) dekhi jati hai
 *   - cookie ghalat / inactive ho to pehli active branch
 */
export async function resolveAdminScope(): Promise<AdminScope | null> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) return null;

  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from("tenants")
    .select("id, name")
    .eq("slug", slug)
    .maybeSingle();
  if (!tenant) return null;

  const branches = await listBranchOptions(tenant.id as string);
  if (branches.length === 0) return null;

  const cookieValue = (await cookies()).get(BRANCH_COOKIE)?.value ?? null;
  const activeBranch = pickActiveBranch(branches, cookieValue) ?? branches[0];

  return {
    tenantId: tenant.id as string,
    tenantName: tenant.name as string,
    branchId: activeBranch.id,
    branchName: activeBranch.name,
    branches,
    activeBranch,
  };
}

export function todayISO(timezoneOffsetHours = 5): string {
  const now = new Date();
  return new Date(now.getTime() + timezoneOffsetHours * 3_600_000).toISOString().slice(0, 10);
}

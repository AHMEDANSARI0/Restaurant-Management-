import { listBranchOptions } from "@/lib/branches/data";
import { pickActiveBranch, type BranchOption } from "@/lib/branches/scope";

/**
 * Phase 55 — report routes ke liye branch scope.
 *
 * Admin pages `resolveAdminScope` use karti hain (headers se tenant). API routes
 * ke paas wo header nahi hota, is liye session ka tenantId + branch (param ya
 * cookie) se branch nikalte hain — aur hamesha usi tenant ki active branch.
 */
export type SessionBranchScope = {
  branchId: string;
  branchName: string;
};

export async function resolveBranchForSession(
  tenantId: string,
  paramBranch: string | null,
  cookieBranch: string | null,
): Promise<SessionBranchScope | null> {
  const branches: BranchOption[] = await listBranchOptions(tenantId);
  if (branches.length === 0) return null;

  const active = pickActiveBranch(branches, paramBranch ?? cookieBranch) ?? branches[0];
  return { branchId: active.id, branchName: active.name };
}

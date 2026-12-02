/**
 * Phase 13 — branch data access (server only).
 *
 * Reads  : branches table + branch_list() / branch_overview() RPCs
 * Writes : branch_create() / branch_update() / branch_assign_members() RPCs
 *          (service_role — validation DB mein hoti hai, taake
 *           code unique, aakhri active branch na band ho, etc.)
 */

import { createAdminClient } from "@/lib/supabase/admin";
import type { BranchOption, BranchOverviewRow } from "@/lib/branches/scope";

export type BranchRecord = BranchOption & {
  phone: string | null;
  timezone: string;
  businessDayCutoff: string;
  publicToken: string | null;
  staffCount: number;
  createdAt: string;
};

type BranchListRow = {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  phone: string | null;
  timezone: string;
  business_day_cutoff: string;
  is_active: boolean;
  created_at: string;
  public_token: string | null;
  staff_count: number;
};

export async function listBranches(tenantId: string): Promise<BranchRecord[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("branch_list", { p_tenant: tenantId });

  if (error) {
    // RPC fail ho to seedha table se padh lein (migration abhi na chali ho)
    const { data: rows } = await admin
      .from("branches")
      .select("id, name, timezone, business_day_cutoff, is_active, created_at")
      .eq("tenant_id", tenantId)
      .order("created_at");
    return (rows ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      code: null,
      city: null,
      phone: null,
      timezone: (row.timezone as string) ?? "Asia/Karachi",
      businessDayCutoff: (row.business_day_cutoff as string) ?? "05:00",
      publicToken: null,
      staffCount: 0,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at as string,
    }));
  }

  return ((data ?? []) as BranchListRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    city: row.city,
    phone: row.phone,
    timezone: row.timezone,
    businessDayCutoff: row.business_day_cutoff,
    publicToken: row.public_token,
    staffCount: row.staff_count,
    isActive: row.is_active,
    createdAt: row.created_at,
  }));
}

export async function listBranchOptions(tenantId: string): Promise<BranchOption[]> {
  const branches = await listBranches(tenantId);
  return branches.map((branch) => ({
    id: branch.id,
    name: branch.name,
    code: branch.code,
    city: branch.city,
    isActive: branch.isActive,
  }));
}

export async function loadBranchOverview(
  tenantId: string,
  range: { today: string; from: string; to: string },
): Promise<BranchOverviewRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("branch_overview", {
    p_tenant: tenantId,
    p_today: range.today,
    p_from: range.from,
    p_to: range.to,
  });

  if (error) {
    console.error("branch_overview failed", error.message);
    const branches = await listBranchOptions(tenantId);
    return branches.map((branch) => ({
      branchId: branch.id,
      name: branch.name,
      code: branch.code,
      city: branch.city,
      isActive: branch.isActive,
      staffCount: 0,
      todayOrders: 0,
      todaySalesMinor: 0,
      periodOrders: 0,
      periodSalesMinor: 0,
      periodNetProfitMinor: 0,
      periodExpensesMinor: 0,
      periodFoodCostMinor: 0,
    }));
  }

  type Row = {
    out_branch_id: string;
    out_name: string;
    out_code: string | null;
    out_city: string | null;
    out_is_active: boolean;
    out_staff_count: number;
    out_today_orders: number;
    out_today_sales_minor: number | string;
    out_period_orders: number;
    out_period_sales_minor: number | string;
    out_period_net_profit_minor: number | string;
    out_period_expenses_minor: number | string;
    out_period_food_cost_minor: number | string;
  };

  return ((data ?? []) as Row[]).map((row) => ({
    branchId: row.out_branch_id,
    name: row.out_name,
    code: row.out_code,
    city: row.out_city,
    isActive: row.out_is_active,
    staffCount: Number(row.out_staff_count ?? 0),
    todayOrders: Number(row.out_today_orders ?? 0),
    todaySalesMinor: Number(row.out_today_sales_minor ?? 0),
    periodOrders: Number(row.out_period_orders ?? 0),
    periodSalesMinor: Number(row.out_period_sales_minor ?? 0),
    periodNetProfitMinor: Number(row.out_period_net_profit_minor ?? 0),
    periodExpensesMinor: Number(row.out_period_expenses_minor ?? 0),
    periodFoodCostMinor: Number(row.out_period_food_cost_minor ?? 0),
  }));
}

export type BranchInput = {
  name: string;
  code?: string;
  city?: string;
  phone?: string;
};

export type BranchWriteResult =
  | { ok: true; branchId: string; code: string | null }
  | { ok: false; error: string };

export async function createBranch(tenantId: string, input: BranchInput): Promise<BranchWriteResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("branch_create", {
    p: {
      tenant_id: tenantId,
      name: input.name,
      code: input.code ?? null,
      city: input.city ?? null,
      phone: input.phone ?? null,
    },
  });

  if (error) return { ok: false, error: error.message };

  const row = (data ?? {}) as { out_branch_id?: string; out_code?: string | null };
  if (!row.out_branch_id) return { ok: false, error: "branch-create-failed" };
  return { ok: true, branchId: row.out_branch_id, code: row.out_code ?? null };
}

export async function updateBranch(
  tenantId: string,
  branchId: string,
  input: BranchInput & { isActive?: boolean },
): Promise<BranchWriteResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("branch_update", {
    p: {
      tenant_id: tenantId,
      branch_id: branchId,
      name: input.name,
      code: input.code ?? null,
      city: input.city ?? null,
      phone: input.phone ?? null,
      is_active: input.isActive ?? null,
    },
  });

  if (error) return { ok: false, error: error.message };

  const row = (data ?? {}) as { out_branch_id?: string; out_code?: string | null };
  if (!row.out_branch_id) return { ok: false, error: "branch-update-failed" };
  return { ok: true, branchId: row.out_branch_id, code: row.out_code ?? null };
}

export async function assignBranchMembers(
  tenantId: string,
  branchId: string,
  profileIds: string[],
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("branch_assign_members", {
    p_tenant: tenantId,
    p_branch: branchId,
    p_profile_ids: profileIds,
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true, count: Number(data ?? 0) };
}

export type StaffRow = {
  id: string;
  fullName: string;
  role: string;
  branchId: string | null;
  isActive: boolean;
};

export async function listTenantStaff(tenantId: string): Promise<StaffRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, full_name, role, branch_id, is_active")
    .eq("tenant_id", tenantId)
    .order("full_name");

  return (data ?? []).map((row) => ({
    id: row.id as string,
    fullName: row.full_name as string,
    role: row.role as string,
    branchId: (row.branch_id as string | null) ?? null,
    isActive: Boolean(row.is_active),
  }));
}

/** branch_id → assigned profile ids (branch_members) */
export async function listBranchMembers(tenantId: string): Promise<Record<string, string[]>> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("branch_members")
    .select("branch_id, profile_id")
    .eq("tenant_id", tenantId);

  if (error) return {};

  const map: Record<string, string[]> = {};
  for (const row of (data ?? []) as { branch_id: string; profile_id: string }[]) {
    map[row.branch_id] = [...(map[row.branch_id] ?? []), row.profile_id];
  }
  return map;
}

/** PIN login ke liye: is staff ko kaun si branches par kaam karne ki ijazat hai. */
export async function listBranchesForProfile(
  tenantId: string,
  profile: { id: string; branchId: string | null; role: string },
): Promise<BranchOption[]> {
  const branches = await listBranchOptions(tenantId);
  const active = branches.filter((branch) => branch.isActive);

  if (profile.role === "owner") return active;

  const admin = createAdminClient();
  const { data } = await admin
    .from("branch_members")
    .select("branch_id")
    .eq("tenant_id", tenantId)
    .eq("profile_id", profile.id);

  const allowed = new Set<string>((data ?? []).map((row) => row.branch_id as string));
  if (profile.branchId) allowed.add(profile.branchId);

  return active.filter((branch) => allowed.has(branch.id));
}

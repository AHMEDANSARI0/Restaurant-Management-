/**
 * Phase 13 — multi-branch scope helpers.
 *
 * Yahan sirf pure functions hain (koi DB/Next import nahi) taake unit tests
 * asani se chal sakein. DB access `lib/branches/data.ts` mein hai.
 */

export const BRANCH_COOKIE = "branch";

export type BranchOption = {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  isActive: boolean;
};

/**
 * Active branch chunte hain:
 *   1. cookie mein jo branch id/code likha hai — agar wo allowed aur active hai
 *   2. warna pehli active branch
 */
export function pickActiveBranch(
  branches: BranchOption[],
  cookieValue: string | null | undefined,
): BranchOption | null {
  if (branches.length === 0) return null;

  const active = branches.filter((branch) => branch.isActive);
  const pool = active.length > 0 ? active : branches;
  const wanted = (cookieValue ?? "").trim();

  if (wanted) {
    const byId = pool.find((branch) => branch.id === wanted);
    if (byId) return byId;

    const byCode = pool.find(
      (branch) => branch.code != null && branch.code.toLowerCase() === wanted.toLowerCase(),
    );
    if (byCode) return byCode;
  }

  return pool[0] ?? null;
}

/** Switcher / headings ke liye label: "Gulshan Branch · GLN-02" */
export function branchLabel(branch: BranchOption | null | undefined): string {
  if (!branch) return "";
  const code = branch.code?.trim();
  return code ? `${branch.name} · ${code}` : branch.name;
}

export type BranchOverviewRow = {
  branchId: string;
  name: string;
  code: string | null;
  city: string | null;
  isActive: boolean;
  staffCount: number;
  todayOrders: number;
  todaySalesMinor: number;
  periodOrders: number;
  periodSalesMinor: number;
  periodNetProfitMinor: number;
  periodExpensesMinor: number;
  periodFoodCostMinor: number;
};

export type BranchTotals = {
  branches: number;
  activeBranches: number;
  staffCount: number;
  todayOrders: number;
  todaySalesMinor: number;
  periodOrders: number;
  periodSalesMinor: number;
  periodNetProfitMinor: number;
  periodExpensesMinor: number;
  periodFoodCostMinor: number;
};

/** Comparison table ka footer — sirf active (ya tinon) branches ka total. */
export function totalsFromOverview(rows: BranchOverviewRow[]): BranchTotals {
  const totals: BranchTotals = {
    branches: rows.length,
    activeBranches: 0,
    staffCount: 0,
    todayOrders: 0,
    todaySalesMinor: 0,
    periodOrders: 0,
    periodSalesMinor: 0,
    periodNetProfitMinor: 0,
    periodExpensesMinor: 0,
    periodFoodCostMinor: 0,
  };

  for (const row of rows) {
    if (row.isActive) totals.activeBranches += 1;
    totals.staffCount += row.staffCount;
    totals.todayOrders += row.todayOrders;
    totals.todaySalesMinor += row.todaySalesMinor;
    totals.periodOrders += row.periodOrders;
    totals.periodSalesMinor += row.periodSalesMinor;
    totals.periodNetProfitMinor += row.periodNetProfitMinor;
    totals.periodExpensesMinor += row.periodExpensesMinor;
    totals.periodFoodCostMinor += row.periodFoodCostMinor;
  }

  return totals;
}

/** Branch ke hisse ka net margin (basis points), sales 0 ho to 0. */
export function branchMarginBps(row: BranchOverviewRow): number {
  if (row.periodSalesMinor <= 0) return 0;
  return Math.round((row.periodNetProfitMinor / row.periodSalesMinor) * 10_000);
}

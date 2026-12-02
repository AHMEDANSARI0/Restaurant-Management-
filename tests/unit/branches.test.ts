import { describe, expect, it } from "vitest";
import {
  BRANCH_COOKIE,
  branchLabel,
  branchMarginBps,
  pickActiveBranch,
  totalsFromOverview,
  type BranchOption,
  type BranchOverviewRow,
} from "../../apps/web/lib/branches/scope";

const main: BranchOption = { id: "a1111111-1111-1111-1111-111111111111", name: "Main Branch", code: "MAIN", city: "Karachi", isActive: true };
const gulshan: BranchOption = { id: "a1111111-1111-1111-1111-111111111112", name: "Gulshan Branch", code: "GLN-02", city: "Karachi", isActive: true };
const closed: BranchOption = { id: "a1111111-1111-1111-1111-111111111113", name: "Closed Branch", code: "OLD-01", city: null, isActive: false };

const branches = [main, gulshan, closed];

describe("pickActiveBranch", () => {
  it("uses the cookie branch when it is allowed", () => {
    expect(pickActiveBranch(branches, gulshan.id)?.id).toBe(gulshan.id);
  });

  it("accepts a branch code in the cookie (case-insensitive)", () => {
    expect(pickActiveBranch(branches, "gln-02")?.id).toBe(gulshan.id);
  });

  it("falls back to the first active branch for an unknown cookie", () => {
    expect(pickActiveBranch(branches, "does-not-exist")?.id).toBe(main.id);
  });

  it("never selects an inactive branch even if the cookie points at it", () => {
    expect(pickActiveBranch(branches, closed.id)?.id).toBe(main.id);
  });

  it("falls back to the first branch when there is no cookie", () => {
    expect(pickActiveBranch(branches, null)?.id).toBe(main.id);
    expect(pickActiveBranch(branches, "")?.id).toBe(main.id);
  });

  it("returns null when the tenant has no branches", () => {
    expect(pickActiveBranch([], "any")).toBeNull();
  });

  it("still works when every branch is inactive", () => {
    expect(pickActiveBranch([closed], closed.id)?.id).toBe(closed.id);
  });

  it("uses a stable cookie name", () => {
    expect(BRANCH_COOKIE).toBe("branch");
  });
});

describe("branchLabel", () => {
  it("adds the code when present", () => {
    expect(branchLabel(gulshan)).toBe("Gulshan Branch · GLN-02");
  });

  it("skips the code when missing", () => {
    expect(branchLabel({ ...gulshan, code: null })).toBe("Gulshan Branch");
  });

  it("returns an empty string for no branch", () => {
    expect(branchLabel(null)).toBe("");
  });
});

const row = (overrides: Partial<BranchOverviewRow>): BranchOverviewRow => ({
  branchId: "b1",
  name: "Branch",
  code: "B1",
  city: "Karachi",
  isActive: true,
  staffCount: 4,
  todayOrders: 10,
  todaySalesMinor: 100000,
  periodOrders: 100,
  periodSalesMinor: 1000000,
  periodNetProfitMinor: 200000,
  periodExpensesMinor: 150000,
  periodFoodCostMinor: 400000,
  ...overrides,
});

describe("totalsFromOverview", () => {
  it("adds up every branch", () => {
    const totals = totalsFromOverview([
      row({ branchId: "b1" }),
      row({ branchId: "b2", todayOrders: 5, todaySalesMinor: 50000, periodSalesMinor: 500000, periodNetProfitMinor: 100000, periodExpensesMinor: 50000, periodFoodCostMinor: 200000, staffCount: 2 }),
    ]);

    expect(totals.branches).toBe(2);
    expect(totals.activeBranches).toBe(2);
    expect(totals.staffCount).toBe(6);
    expect(totals.todayOrders).toBe(15);
    expect(totals.todaySalesMinor).toBe(150000);
    expect(totals.periodSalesMinor).toBe(1500000);
    expect(totals.periodNetProfitMinor).toBe(300000);
    expect(totals.periodExpensesMinor).toBe(200000);
    expect(totals.periodFoodCostMinor).toBe(600000);
  });

  it("counts inactive branches but not as active", () => {
    const totals = totalsFromOverview([row({ branchId: "b1" }), row({ branchId: "b2", isActive: false })]);
    expect(totals.branches).toBe(2);
    expect(totals.activeBranches).toBe(1);
  });

  it("handles an empty list", () => {
    const totals = totalsFromOverview([]);
    expect(totals.branches).toBe(0);
    expect(totals.periodNetProfitMinor).toBe(0);
  });
});

describe("branchMarginBps", () => {
  it("computes margin in basis points", () => {
    expect(branchMarginBps(row({ periodSalesMinor: 1000000, periodNetProfitMinor: 200000 }))).toBe(2000);
  });

  it("returns 0 when there is no sale", () => {
    expect(branchMarginBps(row({ periodSalesMinor: 0, periodNetProfitMinor: 50000 }))).toBe(0);
  });

  it("keeps negative profit negative", () => {
    expect(branchMarginBps(row({ periodSalesMinor: 100000, periodNetProfitMinor: -25000 }))).toBe(-2500);
  });
});

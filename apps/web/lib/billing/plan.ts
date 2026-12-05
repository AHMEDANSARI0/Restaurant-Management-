import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 47.1 — plans, limits aur subscription state.
 * Poora hisaab DB karta hai (`tenant_plan`, `plan_usage`, `plan_check`) — yahan sirf
 * types + chhote pure helpers; UI ko koi hisaab khud nahin karna parta.
 */

export type PlanLimits = {
  branches: number | null;
  staff: number | null;
  tables: number | null;
  menu_items: number | null;
  orders_per_month: number | null;
};

export type PlanUsage = {
  branches: number;
  staff: number;
  tables: number;
  menu_items: number;
  orders_per_month: number;
};

export type TenantPlan = {
  hasSubscription: boolean;
  status: "none" | "trial" | "active" | "past_due" | "suspended" | "cancelled";
  planCode: string | null;
  planName: string | null;
  priceMinor: number;
  currency: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  daysLeft: number | null;
  readOnly: boolean;
  reason: string | null;
  limits: PlanLimits;
  usage: PlanUsage;
};

export type PlanRow = {
  id: string;
  code: string | null;
  name: string;
  priceMinor: number;
  currency: string;
  isActive: boolean;
  isPublic: boolean;
  trialDays: number;
  graceDays: number;
  limits: PlanLimits;
};

export const EMPTY_LIMITS: PlanLimits = {
  branches: null,
  staff: null,
  tables: null,
  menu_items: null,
  orders_per_month: null,
};

const EMPTY_USAGE: PlanUsage = {
  branches: 0,
  staff: 0,
  tables: 0,
  menu_items: 0,
  orders_per_month: 0,
};

/** "Rs 4,999" — plan ki qeemat (minor units se). */
export function priceLabel(minor: number, currency = "PKR"): string {
  const major = Math.round(minor / 100);
  const formatted = major.toLocaleString("en-PK");
  return currency === "PKR" ? `Rs ${formatted}` : `${currency} ${formatted}`;
}

/** Usage ka percentage (0–100) — limit na ho to null (matlab "unlimited"). */
export function usagePercent(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null;
  return Math.min(100, Math.round((used / limit) * 100));
}

/** Kis had tak pahuncha: normal / warning (80%+) / full (100%). */
export function usageTone(used: number, limit: number | null): "none" | "normal" | "warning" | "full" {
  const percent = usagePercent(used, limit);
  if (percent === null) return "none";
  if (percent >= 100) return "full";
  if (percent >= 80) return "warning";
  return "normal";
}

/** Kitne din bache — aur us par saaf jumla (demo mein owner ko yehi dikhta hai). */
export function daysLabel(daysLeft: number | null, status: string): string {
  if (daysLeft === null) return "";
  if (status === "cancelled" || status === "suspended") return "";
  if (daysLeft <= 0) return "0 din";
  return `${daysLeft} din baqi`;
}

export async function loadTenantPlan(tenantId: string): Promise<TenantPlan> {
  const admin = createAdminClient();
  const [{ data: plan }, { data: usage }] = await Promise.all([
    admin.rpc("tenant_plan", { p_tenant: tenantId }),
    admin.rpc("plan_usage", { p_tenant: tenantId }),
  ]);

  const raw = (plan ?? {}) as Record<string, unknown>;
  const rawUsage = (usage ?? {}) as Record<string, unknown>;
  const rawLimits = (raw.limits ?? {}) as Record<string, number | null>;

  return {
    hasSubscription: Boolean(raw.has_subscription),
    status: ((raw.status as TenantPlan["status"]) ?? "none"),
    planCode: (raw.plan_code as string | null) ?? null,
    planName: (raw.plan_name as string | null) ?? null,
    priceMinor: Number(raw.price_minor ?? 0),
    currency: (raw.currency as string | null) ?? "PKR",
    trialEndsAt: (raw.trial_ends_at as string | null) ?? null,
    currentPeriodEnd: (raw.current_period_end as string | null) ?? null,
    graceUntil: (raw.grace_until as string | null) ?? null,
    daysLeft: raw.days_left === null || raw.days_left === undefined ? null : Number(raw.days_left),
    readOnly: Boolean(raw.read_only),
    reason: (raw.reason as string | null) ?? null,
    limits: {
      branches: rawLimits.branches ?? null,
      staff: rawLimits.staff ?? null,
      tables: rawLimits.tables ?? null,
      menu_items: rawLimits.menu_items ?? null,
      orders_per_month: rawLimits.orders_per_month ?? null,
    },
    usage: {
      branches: Number(rawUsage.branches ?? EMPTY_USAGE.branches),
      staff: Number(rawUsage.staff ?? EMPTY_USAGE.staff),
      tables: Number(rawUsage.tables ?? EMPTY_USAGE.tables),
      menu_items: Number(rawUsage.menu_items ?? EMPTY_USAGE.menu_items),
      orders_per_month: Number(rawUsage.orders_per_month ?? EMPTY_USAGE.orders_per_month),
    },
  };
}

export async function loadPlans(): Promise<PlanRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("plan_list", {});
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => {
    const limits = (row.limits ?? {}) as Record<string, number | null>;
    return {
      id: row.id as string,
      code: (row.code as string | null) ?? null,
      name: row.name as string,
      priceMinor: Number(row.price_minor ?? 0),
      currency: (row.currency as string | null) ?? "PKR",
      isActive: Boolean(row.is_active),
      isPublic: Boolean(row.is_public),
      trialDays: Number(row.trial_days ?? 14),
      graceDays: Number(row.grace_days ?? 7),
      limits: {
        branches: limits.branches ?? null,
        staff: limits.staff ?? null,
        tables: limits.tables ?? null,
        menu_items: limits.menu_items ?? null,
        orders_per_month: limits.orders_per_month ?? null,
      },
    };
  });
}

/** Platform admin: tenant ka plan badlo (ya trial dobara shuru). */
export async function assignPlan(input: {
  tenantId: string;
  planCode: string;
  status: "trial" | "active" | "past_due" | "suspended" | "cancelled";
  note?: string | null;
}): Promise<{ ok: boolean; planName?: string | null; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("plan_assign", {
    p: {
      tenant_id: input.tenantId,
      plan_code: input.planCode,
      status: input.status,
      note: input.note ?? "",
    },
  });

  if (error || !data) {
    const message = (error?.message ?? "").toLowerCase();
    return { ok: false, error: message.includes("not found") ? "not_found" : "assign_failed" };
  }

  const row = data as { plan_name?: string };
  return { ok: true, planName: row.plan_name ?? null };
}

/** Plan ki had ka saaf jumla: "Branches 2 / 3". */
export function limitLabel(key: keyof PlanLimits): string {
  return key === "orders_per_month" ? "Orders / month" : key.charAt(0).toUpperCase() + key.slice(1);
}

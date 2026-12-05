import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 47.4 — naye tenant ka raasta (onboarding) aur platform ka "kaun kho raha hai" panel.
 * Dono numbers asli data se aate hain — koi nakli progress bar nahi.
 */

export type OnboardingStep = { key: string; done: boolean };

export type Onboarding = {
  tenantId: string;
  score: number;
  steps: OnboardingStep[];
  nextStep: string | null;
  menuItems: number;
  tables: number;
  staff: number;
  orders: number;
  dismissed: boolean;
  doneAt: string | null;
};

export type HealthRow = {
  tenantId: string;
  name: string;
  slug: string;
  status: string;
  subStatus: string;
  lastOrderAt: string | null;
  daysSilent: number | null;
  orders30d: number;
  onboardScore: number;
  trialEndsAt: string | null;
  risk: "high" | "medium" | "new" | "ok";
};

const EMPTY_ONBOARDING: Onboarding = {
  tenantId: "",
  score: 0,
  steps: [],
  nextStep: null,
  menuItems: 0,
  tables: 0,
  staff: 0,
  orders: 0,
  dismissed: false,
  doneAt: null,
};

/** Kis qism ka khatra — rang aur lafz dono isi se. */
export function riskTone(risk: HealthRow["risk"]): "danger" | "warning" | "muted" | "ok" {
  if (risk === "high") return "danger";
  if (risk === "medium") return "warning";
  if (risk === "new") return "muted";
  return "ok";
}

/**
 * Silence ki qism — lafz UI mein tr() se bante hain, yahan sirf haqeeqat.
 * "never" = kabhi order nahi, "today"/"yesterday"/"days" = kitne din.
 */
export type Silence = { kind: "never" } | { kind: "today" } | { kind: "yesterday" } | { kind: "days"; days: number };

export function silenceOf(daysSilent: number | null): Silence {
  if (daysSilent === null) return { kind: "never" };
  if (daysSilent <= 0) return { kind: "today" };
  if (daysSilent === 1) return { kind: "yesterday" };
  return { kind: "days", days: daysSilent };
}

/** Checklist ka agla qadam insaani zubaan mein. */
export const STEP_LABELS: Record<string, { title: string; hint: string; href: string }> = {
  branch: { title: "Branch banayein", hint: "Kam az kam aik branch", href: "/admin/settings" },
  menu: { title: "Menu bharein", hint: "10 items se shuru", href: "/admin/menu" },
  tables: { title: "Tables banayein", hint: "4 tables kaafi hain", href: "/admin/tables" },
  staff: { title: "Staff add karein", hint: "Manager + waiter", href: "/admin/staff" },
  first_order: { title: "Pehla order", hint: "Dummy order se practice", href: "/pos" },
  reports: { title: "Reports dekhein", hint: "5 orders ke baad report", href: "/admin/reports" },
};

export async function loadOnboarding(tenantId: string): Promise<Onboarding> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("tenant_onboarding", { p: { tenant_id: tenantId } });
  if (error || !data) return { ...EMPTY_ONBOARDING, tenantId };

  const row = data as Record<string, unknown>;
  return {
    tenantId: (row.tenant_id as string) ?? tenantId,
    score: Number(row.score ?? 0),
    steps: ((row.steps as OnboardingStep[] | null) ?? []).map((step) => ({
      key: step.key,
      done: Boolean(step.done),
    })),
    nextStep: (row.next_step as string | null) ?? null,
    menuItems: Number(row.menu_items ?? 0),
    tables: Number(row.tables ?? 0),
    staff: Number(row.staff ?? 0),
    orders: Number(row.orders ?? 0),
    dismissed: Boolean(row.dismissed),
    doneAt: (row.done_at as string | null) ?? null,
  };
}

export async function dismissOnboarding(tenantId: string): Promise<{ ok: boolean }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("onboarding_dismiss", { p: { tenant_id: tenantId } });
  return { ok: !error };
}

export async function loadHealth(onlyRisk = false): Promise<HealthRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("platform_health", { p: { only_risk: onlyRisk } });
  if (error || !data) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    tenantId: row.tenant_id as string,
    name: row.name as string,
    slug: row.slug as string,
    status: (row.status as string) ?? "trial",
    subStatus: (row.sub_status as string) ?? "none",
    lastOrderAt: (row.last_order_at as string | null) ?? null,
    daysSilent: row.days_silent === null || row.days_silent === undefined ? null : Number(row.days_silent),
    orders30d: Number(row.orders_30d ?? 0),
    onboardScore: Number(row.onboard_score ?? 0),
    trialEndsAt: (row.trial_ends_at as string | null) ?? null,
    risk: (row.risk as HealthRow["risk"]) ?? "ok",
  }));
}

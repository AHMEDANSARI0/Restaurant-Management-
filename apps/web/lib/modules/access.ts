import { createAdminClient } from "@/lib/supabase/admin";
import {
  enabledModules,
  moduleDefinition,
  modulesForHint,
  resolveModuleState,
  type ModuleCode,
} from "@/lib/modules/registry";

export class ModuleDisabledError extends Error {
  readonly code: ModuleCode;
  constructor(code: ModuleCode) {
    super(`module disabled: ${code}`);
    this.name = "ModuleDisabledError";
    this.code = code;
  }
}

export type TenantModules = {
  overrides: Map<string, boolean>;
  planModules: Map<string, boolean>;
  enabled: ModuleCode[];
  has: (code: ModuleCode) => boolean;
};

async function loadPlanModules(planId: string | null): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  if (!planId) return out;
  const admin = createAdminClient();
  const { data, error } = await admin.from("plan_modules").select("module_code, enabled").eq("plan_id", planId);
  if (error) return out;
  for (const row of data ?? []) out.set(row.module_code as string, Boolean(row.enabled));
  return out;
}

async function loadOverrides(tenantId: string): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("tenant_modules")
    .select("module_code, enabled")
    .eq("tenant_id", tenantId);
  if (error) return out;
  for (const row of data ?? []) out.set(row.module_code as string, Boolean(row.enabled));
  return out;
}

export async function loadTenantModules(tenantId: string, planId: string | null): Promise<TenantModules> {
  const [overrides, planModules] = await Promise.all([loadOverrides(tenantId), loadPlanModules(planId)]);
  const enabled = enabledModules(overrides, planModules);
  const enabledSet = new Set<ModuleCode>(enabled);
  return {
    overrides,
    planModules,
    enabled,
    has: (code: ModuleCode) => enabledSet.has(code),
  };
}

export function hasModuleIn(state: TenantModules, code: ModuleCode): boolean {
  return state.has(code);
}

export function assertModule(state: TenantModules, code: ModuleCode): void {
  if (!state.has(code)) throw new ModuleDisabledError(code);
}

export function assertModuleForPath(state: TenantModules, path: string): void {
  const required = modulesForHint(path);
  for (const code of required) {
    if (state.has(code)) return;
  }
  if (required.length > 0) throw new ModuleDisabledError(required[0]);
}

export function moduleLabel(code: ModuleCode, locale: string): string {
  const definition = moduleDefinition(code);
  return locale.startsWith("ur") ? definition.nameUr : definition.name;
}

export function moduleStateFor(
  code: ModuleCode,
  overrides: ReadonlyMap<string, boolean>,
  planModules: ReadonlyMap<string, boolean>,
): { enabled: boolean; source: "tenant" | "plan" | "default" } {
  if (overrides.has(code)) return { enabled: overrides.get(code) === true, source: "tenant" };
  if (planModules.has(code)) return { enabled: planModules.get(code) === true, source: "plan" };
  return { enabled: resolveModuleState(code, overrides, planModules), source: "default" };
}

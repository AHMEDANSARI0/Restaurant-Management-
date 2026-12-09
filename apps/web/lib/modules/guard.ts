import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTenantModules, ModuleDisabledError } from "@/lib/modules/access";
import type { ModuleCode } from "@/lib/modules/registry";

/**
 * Phase 58 — entitlement ka server-side pehra.
 *
 * Phase 49 (M0) mein modules/entitlements ki tables bani thin aur
 * `loadTenantModules()` bhi likha hua tha — magar **koi route use hi nahi karta
 * tha**. Yani plan se module hata dene ka koi asar nahi hota tha: screen chhup
 * jati, API khuli rehti.
 *
 * Ab har channel ka apna gate hai: jab tenant ke paas module na ho to API 402
 * (`module_disabled`) deti hai, 500 nahi — aur screen ke paas iska saaf jawab hai.
 */

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; has: Set<ModuleCode> }>();

export async function tenantHasModule(tenantId: string, code: ModuleCode): Promise<boolean> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.has.has(code);

  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from("tenants")
    .select("plan_id")
    .eq("id", tenantId)
    .maybeSingle();

  const state = await loadTenantModules(tenantId, (tenant?.plan_id as string | null) ?? null);
  cache.set(tenantId, { at: Date.now(), has: new Set(state.enabled) });

  return state.has(code);
}

export function clearModuleCache(): void {
  cache.clear();
}

/**
 * Route ke shuru mein: `const blocked = await requireModule(tenantId, "deals")`.
 * Na ho to NextResponse (402) wapas karein, warna null.
 */
export async function requireModule(
  tenantId: string,
  code: ModuleCode,
  message?: string,
): Promise<NextResponse | null> {
  const has = await tenantHasModule(tenantId, code);
  if (has) return null;

  return NextResponse.json(
    {
      error: "module_disabled",
      module: code,
      message: message ?? "This module is not in your plan. Ask the owner to enable it in Settings → Modules.",
    },
    { status: 402 },
  );
}

/** Server actions / pages ke liye: throw karna behtar hai. */
export async function assertModule(tenantId: string, code: ModuleCode): Promise<void> {
  const has = await tenantHasModule(tenantId, code);
  if (!has) throw new ModuleDisabledError(code);
}

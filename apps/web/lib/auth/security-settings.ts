import { createAdminClient } from "@/lib/supabase/admin";
import {
  SECURITY_DEFAULTS,
  securitySettingsFromRows,
  type SecuritySettings,
} from "@/lib/auth/security-defaults";

/**
 * Phase 57 — tenant ki security settings DB se (30 second cache).
 *
 * Pure hisaab `security-defaults.ts` mein hai; yahan sirf padhna aur cache.
 * DB down ho to defaults — POS is wajah se kabhi na ruke.
 */

export { SECURITY_DEFAULTS, securitySettingsFromRows };
export type { SecuritySettings };

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: SecuritySettings }>();

export async function loadSecuritySettings(tenantId: string): Promise<SecuritySettings> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("settings")
      .select("key, value")
      .eq("tenant_id", tenantId)
      .eq("scope", "tenant");

    const value = securitySettingsFromRows((data ?? []) as Array<{ key: string; value: unknown }>);
    cache.set(tenantId, { at: Date.now(), value });
    return value;
  } catch {
    return SECURITY_DEFAULTS;
  }
}

export function clearSecuritySettingsCache(): void {
  cache.clear();
}

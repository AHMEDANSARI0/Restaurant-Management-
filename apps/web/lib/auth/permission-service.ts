import { createAdminClient } from "@/lib/supabase/admin";
import { warn } from "@/lib/logger";
import { can, keysForRole, PermissionDeniedError, SENSITIVE_ACTIONS } from "@/lib/auth/permissions";
import { logSecurityEvent } from "@/lib/security/events";

/**
 * Phase 57 — server-side permission check (asli sach DB se).
 *
 * `public.role_permission_keys(tenant)` ek hi call mein poora matrix deta hai
 * (`{manager:[...], cashier:[...]}`) — har request par 3 table join karne se
 * behtar, aur 60 second cache ke saath.
 *
 * Agar DB se matrix na mile to `can()` role ke fallback matrix par jata hai —
 * magar unknown role par `false` (yani **deny**, allow nahi).
 */

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; keys: string[] | null }>();

export async function loadGrantedKeys(tenantId: string, role: string): Promise<string[] | null> {
  const cacheKey = `${tenantId}:${role}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.keys;

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("role_permission_keys", { p_tenant: tenantId });
    if (error) {
      warn("permission matrix failed", { message: error.message });
      return null;
    }

    const keys = keysForRole(data, role);
    cache.set(cacheKey, { at: Date.now(), keys });
    return keys;
  } catch (err) {
    warn("permission matrix threw", {
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function canDo(tenantId: string, role: string, key: string): Promise<boolean> {
  const keys = await loadGrantedKeys(tenantId, role);
  return can(role, key, keys);
}

/**
 * Sensitive action ke liye: permission + event.
 * Na ho to `PermissionDeniedError` (route 403 banata hai) aur `permission_denied`
 * security event likha jata hai — kis ne kya karne ki koshish ki, wo pata rehna
 * chahiye (ye hi woh cheez hai jo baad mein "kisi ne refund try kiya" batati hai).
 */
export async function requireSensitive(input: {
  tenantId: string;
  role: string;
  profileId: string | null;
  branchId?: string | null;
  action: keyof typeof SENSITIVE_ACTIONS | string;
  ip?: string | null;
}): Promise<void> {
  const spec = SENSITIVE_ACTIONS[input.action];
  const permission = spec?.permission ?? input.action;

  const allowed = await canDo(input.tenantId, input.role, permission);
  if (allowed) return;

  await logSecurityEvent({
    tenantId: input.tenantId,
    branchId: input.branchId ?? null,
    profileId: input.profileId,
    kind: "permission_denied",
    detail: { permission, role: input.role, action: input.action },
    ip: input.ip,
  });

  throw new PermissionDeniedError(permission, input.role);
}

export function clearPermissionCache(): void {
  cache.clear();
}

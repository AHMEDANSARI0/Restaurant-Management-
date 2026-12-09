import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 52 — customer-facing second display ka token.
 *
 * Token tenant settings mein rehta hai (`pos.display_token`) aur sirf staff ise dekhta hai;
 * public route sirf us token ke zariye **ek** khula order padhta hai (koi list, koi
 * customer data, koi write nahi). Token na ho to pehli dafa staff ke kehne par banti hai.
 */

const KEY = "pos.display_token";

export type DisplayToken = { token: string; createdAt: string | null };

function newToken(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
}

export async function ensureDisplayToken(tenantId: string): Promise<DisplayToken> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("settings")
    .select("id, value")
    .eq("tenant_id", tenantId)
    .eq("scope", "tenant")
    .eq("scope_id", "")
    .eq("key", KEY)
    .maybeSingle();

  if (data) {
    const value = (data as { value: { token?: string; createdAt?: string } }).value;
    if (value?.token) return { token: value.token, createdAt: value.createdAt ?? null };
  }

  const token = newToken();
  const payload = { token, createdAt: new Date().toISOString() };

  const { error } = await admin
    .from("settings")
    .upsert(
      { tenant_id: tenantId, scope: "tenant", scope_id: "", key: KEY, value: payload },
      { onConflict: "tenant_id,scope,scope_id,key" },
    );

  if (error) throw new Error(error.message);
  return { token, createdAt: payload.createdAt };
}

/** Public route ke liye: token se tenant nikalna. Ghalath token par null. */
export async function tenantByDisplayToken(token: string): Promise<string | null> {
  if (!/^[a-f0-9]{24}$/.test(token)) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("settings")
    .select("tenant_id, value")
    .eq("scope", "tenant")
    .eq("scope_id", "")
    .eq("key", KEY)
    .contains("value", { token })
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  const value = (data as { value: { token?: string } }).value;
  return value?.token === token ? (data as { tenant_id: string }).tenant_id : null;
}

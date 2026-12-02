import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

export type TenantContext = {
  id: string;
  slug: string;
  name: string;
};

export async function getTenantSlug(): Promise<string | null> {
  const headerStore = await headers();
  return headerStore.get("x-tenant-slug");
}

export async function getTenantBySlug(slug: string): Promise<TenantContext | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("tenants")
    .select("id, slug, name")
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();

  return data ?? null;
}

export async function getCurrentTenant(): Promise<TenantContext | null> {
  const slug = await getTenantSlug();
  if (!slug) return null;
  return getTenantBySlug(slug);
}

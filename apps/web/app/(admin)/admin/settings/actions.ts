"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getSettingDefinition,
  validateSettingValue,
  nextVersion,
} from "@restaurant/settings-engine";
import { writeAudit } from "@/lib/audit";

async function resolveTenantId(): Promise<string | null> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("tenants").select("id").eq("slug", slug).single();
  return data?.id ?? null;
}

export async function saveDraftAction(formData: FormData): Promise<void> {
  const tenantId = await resolveTenantId();
  if (!tenantId) redirect("/admin/settings?error=no-tenant");

  const key = String(formData.get("key") ?? "");
  const scope = String(formData.get("scope") ?? "tenant") as "tenant" | "branch" | "order_type";
  const scopeId = String(formData.get("scopeId") ?? "");
  const rawValue = String(formData.get("value") ?? "");

  const def = getSettingDefinition(key);
  if (!def) redirect("/admin/settings?error=unknown-key");

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    redirect("/admin/settings?error=invalid-json");
  }

  let value: unknown;
  try {
    value = validateSettingValue(key, parsed);
  } catch {
    redirect("/admin/settings?error=invalid-value");
  }

  const admin = createAdminClient();
  const { data: versions } = await admin
    .from("settings_versions")
    .select("version")
    .eq("tenant_id", tenantId)
    .eq("scope", scope)
    .eq("scope_id", scopeId)
    .eq("key", key);

  const version = nextVersion(
    (versions ?? []).map((v) => ({
      id: "",
      tenantId,
      scope,
      scopeId,
      key,
      version: v.version,
      value: null,
      status: "draft" as const,
      createdBy: null,
      publishedAt: null,
      createdAt: "",
    })),
  );

  await admin.from("settings_versions").insert({
    tenant_id: tenantId,
    scope,
    scope_id: scopeId,
    key,
    version,
    value,
    status: "draft",
  });

  await writeAudit({
    tenantId,
    action: "settings.draft",
    entityType: "setting",
    entityId: `${scope}:${scopeId}:${key}`,
    after: { version, value },
  });

  redirect("/admin/settings?saved=draft");
}

export async function publishAction(formData: FormData): Promise<void> {
  const tenantId = await resolveTenantId();
  if (!tenantId) redirect("/admin/settings?error=no-tenant");

  const versionId = String(formData.get("versionId") ?? "");
  const admin = createAdminClient();

  const { data: row } = await admin
    .from("settings_versions")
    .select("*")
    .eq("id", versionId)
    .eq("tenant_id", tenantId)
    .single();
  if (!row) redirect("/admin/settings?error=not-found");

  await admin
    .from("settings_versions")
    .update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", versionId);

  await admin.from("settings").upsert(
    {
      tenant_id: tenantId,
      scope: row.scope,
      scope_id: row.scope_id,
      key: row.key,
      value: row.value,
      version: row.version,
    },
    { onConflict: "tenant_id,scope,scope_id,key" },
  );

  await writeAudit({
    tenantId,
    action: "settings.publish",
    entityType: "setting",
    entityId: `${row.scope}:${row.scope_id}:${row.key}`,
    after: { version: row.version, value: row.value },
  });

  redirect("/admin/settings?saved=published");
}

export async function rollbackAction(formData: FormData): Promise<void> {
  const tenantId = await resolveTenantId();
  if (!tenantId) redirect("/admin/settings?error=no-tenant");

  const versionId = String(formData.get("versionId") ?? "");
  const admin = createAdminClient();

  const { data: row } = await admin
    .from("settings_versions")
    .select("*")
    .eq("id", versionId)
    .eq("tenant_id", tenantId)
    .single();
  if (!row) redirect("/admin/settings?error=not-found");

  const { data: versions } = await admin
    .from("settings_versions")
    .select("version")
    .eq("tenant_id", tenantId)
    .eq("scope", row.scope)
    .eq("scope_id", row.scope_id)
    .eq("key", row.key);

  const version = nextVersion(
    (versions ?? []).map((v) => ({
      id: "",
      tenantId,
      scope: row.scope,
      scopeId: row.scope_id,
      key: row.key,
      version: v.version,
      value: null,
      status: "published" as const,
      createdBy: null,
      publishedAt: null,
      createdAt: "",
    })),
  );

  await admin.from("settings_versions").insert({
    tenant_id: tenantId,
    scope: row.scope,
    scope_id: row.scope_id,
    key: row.key,
    version,
    value: row.value,
    status: "published",
    published_at: new Date().toISOString(),
  });

  await admin.from("settings").upsert(
    {
      tenant_id: tenantId,
      scope: row.scope,
      scope_id: row.scope_id,
      key: row.key,
      value: row.value,
      version,
    },
    { onConflict: "tenant_id,scope,scope_id,key" },
  );

  await writeAudit({
    tenantId,
    action: "settings.rollback",
    entityType: "setting",
    entityId: `${row.scope}:${row.scope_id}:${row.key}`,
    after: { version, value: row.value, rolledBackFrom: row.version },
  });

  redirect("/admin/settings?saved=rolled-back");
}

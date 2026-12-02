"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { IMPORT_ENTITIES } from "@/lib/import/entities";

const previewSchema = z.object({
  entity: z.string().min(1),
  fileName: z.string().max(120).optional(),
  rows: z.string().max(2_000_000),
  mapping: z.string().max(8000).optional(),
});

export async function previewImportAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/import");

  const parsed = previewSchema.safeParse({
    entity: formData.get("entity"),
    fileName: formData.get("fileName") ?? undefined,
    rows: formData.get("rows") ?? "[]",
    mapping: formData.get("mapping") ?? "{}",
  });

  if (!parsed.success) redirect("/admin/import?error=invalid");

  if (!IMPORT_ENTITIES.some((entity) => entity.key === parsed.data.entity)) {
    redirect("/admin/import?error=unknown-entity");
  }

  let rows: Array<Record<string, string>>;
  let mapping: Record<string, string> = {};
  try {
    const rawRows = JSON.parse(parsed.data.rows) as unknown;
    if (!Array.isArray(rawRows) || rawRows.length === 0) throw new Error("empty");
    rows = rawRows.slice(0, 2000).map((row) => {
      const source = (row ?? {}) as Record<string, unknown>;
      const clean: Record<string, string> = {};
      for (const [key, value] of Object.entries(source)) {
        clean[key] = value === null || value === undefined ? "" : String(value).slice(0, 300);
      }
      return clean;
    });
    mapping = JSON.parse(parsed.data.mapping ?? "{}") as Record<string, string>;
  } catch {
    redirect("/admin/import?error=invalid-rows");
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("import_begin", {
    p_payload: {
      tenant_id: scope.tenantId,
      entity: parsed.data.entity,
      file_name: parsed.data.fileName ?? null,
      mapping,
      rows,
    },
  });

  if (error) {
    console.error("import preview failed", error.message);
    redirect(`/admin/import?error=${encodeURIComponent(error.message.slice(0, 80))}`);
  }

  const batch = (Array.isArray(data) ? data[0] : data) as { out_batch?: string } | undefined;
  revalidatePath("/admin/import");
  redirect(`/admin/import?batch=${batch?.out_batch ?? ""}`);
}

export async function commitImportAction(formData: FormData) {
  const batchId = String(formData.get("batchId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) redirect("/admin/import?error=invalid-batch");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("import_commit", { p_batch: batchId });

  if (error) {
    console.error("import commit failed", error.message);
    redirect(`/admin/import?batch=${batchId}&error=${encodeURIComponent(error.message.slice(0, 80))}`);
  }

  const result = (Array.isArray(data) ? data[0] : data) as { out_inserted?: number; out_failed?: number } | undefined;
  revalidatePath("/admin/import");
  redirect(`/admin/import?batch=${batchId}&ok=committed&inserted=${result?.out_inserted ?? 0}&failed=${result?.out_failed ?? 0}`);
}

export async function rollbackImportAction(formData: FormData) {
  const batchId = String(formData.get("batchId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) redirect("/admin/import?error=invalid-batch");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("import_rollback", { p_batch: batchId });

  if (error) {
    console.error("import rollback failed", error.message);
    redirect(`/admin/import?batch=${batchId}&error=${encodeURIComponent(error.message.slice(0, 80))}`);
  }

  const result = (Array.isArray(data) ? data[0] : data) as { out_removed?: number } | undefined;
  revalidatePath("/admin/import");
  redirect(`/admin/import?batch=${batchId}&ok=rolled-back&removed=${result?.out_removed ?? 0}`);
}

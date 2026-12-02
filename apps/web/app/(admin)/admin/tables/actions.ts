"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import {
  createTable,
  rotateTableToken,
  setTableActive,
  updateTable,
} from "@/lib/tables/data";
import { normalizeTableCode } from "@/lib/tables/board";

/**
 * Phase 22 — tables ke server actions. Sab kuch tenant + branch ke andar
 * rehta hai (scope admin session se aata hai, form se nahi).
 */

const BASE = "/admin/tables";

function seatsOf(raw: FormDataEntryValue | null): number {
  const value = Number(String(raw ?? "4"));
  if (!Number.isFinite(value)) return 4;
  return Math.min(99, Math.max(1, Math.round(value)));
}

export async function createTableAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const code = normalizeTableCode(String(formData.get("code") ?? ""));
  const name = String(formData.get("name") ?? "").trim();
  const zone = String(formData.get("zone") ?? "").trim();

  if (code.length === 0) redirect(`${BASE}?error=invalid-code`);

  const result = await createTable({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    code,
    name: name || null,
    seats: seatsOf(formData.get("seats")),
    zone: zone || null,
  });

  if (!result.ok) redirect(`${BASE}?error=${result.error}&code=${encodeURIComponent(code)}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "table.created",
    entityType: "dining_table",
    entityId: result.id,
    after: { code, name: name || null, seats: seatsOf(formData.get("seats")), zone: zone || null },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=created`);
}

export async function updateTableAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const tableId = String(formData.get("tableId") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(tableId)) redirect(`${BASE}?error=invalid-table`);

  const name = String(formData.get("name") ?? "").trim();
  const zone = String(formData.get("zone") ?? "").trim();

  const result = await updateTable({
    tenantId: scope.tenantId,
    tableId,
    name: name || null,
    seats: seatsOf(formData.get("seats")),
    zone: zone || null,
  });

  if (!result.ok) redirect(`${BASE}?error=${result.error}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "table.updated",
    entityType: "dining_table",
    entityId: tableId,
    after: { name: name || null, seats: seatsOf(formData.get("seats")), zone: zone || null },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=updated`);
}

export async function setTableActiveAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const tableId = String(formData.get("tableId") ?? "");
  const active = String(formData.get("active") ?? "") === "true";
  if (!/^[0-9a-fA-F-]{36}$/.test(tableId)) redirect(`${BASE}?error=invalid-table`);

  const result = await setTableActive({ tenantId: scope.tenantId, tableId, active });
  if (!result.ok) redirect(`${BASE}?error=${result.error}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: active ? "table.restored" : "table.archived",
    entityType: "dining_table",
    entityId: tableId,
    after: { isActive: active },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=${active ? "restored" : "archived"}`);
}

export async function rotateTableTokenAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const tableId = String(formData.get("tableId") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(tableId)) redirect(`${BASE}?error=invalid-table`);

  const result = await rotateTableToken({ tenantId: scope.tenantId, tableId });
  if (!result.ok) {
    logError("tables.rotate_action_failed", { error: result.error });
    redirect(`${BASE}?error=${result.error}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "table.qr_rotated",
    entityType: "dining_table",
    entityId: tableId,
    after: { rotated: true },
  });

  revalidatePath(BASE);
  revalidatePath(`${BASE}/qr`);
  redirect(`${BASE}?saved=rotated`);
}

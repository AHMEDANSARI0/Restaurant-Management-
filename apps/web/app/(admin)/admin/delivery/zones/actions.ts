"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { removeDeliveryZone, saveDeliveryZone } from "@/lib/delivery/zones-data";
import { isZoneKind, parsePolygonText, zoneIssues, type ZoneKind, type Point } from "@/lib/delivery/zones";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/delivery/zones";

function text(formData: FormData, key: string, max = 200): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function int(formData: FormData, key: string, fallback = 0): number {
  const value = Number(String(formData.get(key) ?? "").replace(/,/g, ""));
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

function decimal(formData: FormData, key: string): number | null {
  const raw = String(formData.get(key) ?? "").trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function optionalInt(formData: FormData, key: string): number | null {
  const raw = String(formData.get(key) ?? "").trim();
  if (!raw) return null;
  const value = Number(raw.replace(/,/g, ""));
  return Number.isFinite(value) ? Math.round(value) : null;
}

export async function saveZoneAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = text(formData, "id", 40) || null;
  const name = text(formData, "name", 60);
  const rawKind = text(formData, "kind", 20);
  const kind: ZoneKind = isZoneKind(rawKind) ? rawKind : "circle";

  let polygon: Point[] | null = null;
  let polygonProblems: string[] = [];

  if (kind === "polygon") {
    const parsed = parsePolygonText(String(formData.get("points") ?? ""));
    polygon = parsed.points;
    polygonProblems = parsed.problems;
  }

  const input = {
    name,
    kind,
    centerLat: kind === "circle" ? decimal(formData, "centerLat") : null,
    centerLng: kind === "circle" ? decimal(formData, "centerLng") : null,
    radiusM: kind === "circle" ? optionalInt(formData, "radiusM") : null,
    polygon,
    minOrderMinor: int(formData, "minOrder"),
    deliveryFeeMinor: int(formData, "fee"),
    freeDeliveryMinor: optionalInt(formData, "freeDelivery"),
    etaMinutes: int(formData, "eta", 35),
    priority: int(formData, "priority", 0),
    isActive: formData.get("isActive") !== "0",
  };

  const issues = [...zoneIssues({ ...input, polygonProblems }), ...polygonProblems];

  if (issues.length > 0) redirect(`${BASE}?error=${issues[0]}`);

  const result = await saveDeliveryZone({ ...input, tenantId: scope.tenantId, branchId: scope.branchId, id });

  if (!result.ok) {
    logError("delivery.zone_save_failed", { error: result.error });
    redirect(`${BASE}?error=${result.error}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: id ? "delivery.zone_updated" : "delivery.zone_created",
    entityType: "delivery_zone",
    entityId: result.id,
    after: { name, kind, fee: input.deliveryFeeMinor, minimum: input.minOrderMinor },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=1`);
}

export async function removeZoneAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = text(formData, "id", 40);
  if (!id) redirect(`${BASE}?error=not_found`);

  const result = await removeDeliveryZone(scope.tenantId, id);
  if (!result.ok) redirect(`${BASE}?error=${result.error ?? "remove_failed"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "delivery.zone_removed",
    entityType: "delivery_zone",
    entityId: id,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=1`);
}

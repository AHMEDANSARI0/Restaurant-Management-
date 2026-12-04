import { createAdminClient } from "@/lib/supabase/admin";
import {
  isZoneKind,
  type DeliveryZone,
  type Point,
  type ZoneInput,
} from "@/lib/delivery/zones";

export type ZoneActionResult = { ok: true; id: string } | { ok: false; error: string };

export type RemoteQuote = {
  inZone: boolean;
  zoneId: string | null;
  zoneName: string | null;
  feeMinor: number;
  listFeeMinor: number;
  minOrderMinor: number;
  meetsMinimum: boolean;
  freeDeliveryMinor: number | null;
  etaMinutes: number;
  distanceM: number | null;
};

type ZoneRow = {
  id: string;
  name: string;
  kind: string;
  center_lat: number | null;
  center_lng: number | null;
  radius_m: number | null;
  polygon: unknown;
  min_order_minor: number;
  delivery_fee_minor: number;
  free_delivery_minor: number | null;
  eta_minutes: number;
  priority: number;
  is_active: boolean;
};

function mapPolygon(raw: unknown): Point[] | null {
  if (!Array.isArray(raw)) return null;

  const points: Point[] = [];
  for (const entry of raw) {
    if (Array.isArray(entry) && entry.length === 2) {
      const lat = Number(entry[0]);
      const lng = Number(entry[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng });
      continue;
    }
    if (entry && typeof entry === "object") {
      const lat = Number((entry as Point).lat);
      const lng = Number((entry as { lng?: number }).lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng });
    }
  }

  return points.length >= 3 ? points : null;
}

function mapZone(row: ZoneRow): DeliveryZone {
  const kind = isZoneKind(String(row.kind)) ? String(row.kind) : "circle";

  return {
    id: row.id,
    name: row.name,
    kind: kind as DeliveryZone["kind"],
    centerLat: row.center_lat === null ? null : Number(row.center_lat),
    centerLng: row.center_lng === null ? null : Number(row.center_lng),
    radiusM: row.radius_m === null ? null : Number(row.radius_m),
    polygon: mapPolygon(row.polygon),
    minOrderMinor: Number(row.min_order_minor),
    deliveryFeeMinor: Number(row.delivery_fee_minor),
    freeDeliveryMinor: row.free_delivery_minor === null ? null : Number(row.free_delivery_minor),
    etaMinutes: Number(row.eta_minutes),
    priority: Number(row.priority),
    isActive: Boolean(row.is_active),
  };
}

const ZONE_COLUMNS =
  "id, name, kind, center_lat, center_lng, radius_m, polygon, min_order_minor, delivery_fee_minor, free_delivery_minor, eta_minutes, priority, is_active";

export async function loadDeliveryZones(tenantId: string, branchId: string): Promise<DeliveryZone[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("delivery_zones")
    .select(ZONE_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .order("priority", { ascending: false })
    .order("delivery_fee_minor")
    .order("name");

  return ((data ?? []) as ZoneRow[]).map(mapZone);
}

export async function saveDeliveryZone(input: ZoneInput & {
  tenantId: string;
  branchId: string;
  id?: string | null;
}): Promise<ZoneActionResult> {
  const admin = createAdminClient();
  const payload: Record<string, unknown> = {
    tenant_id: input.tenantId,
    branch_id: input.branchId,
    id: input.id ?? "",
    name: input.name,
    kind: input.kind,
    min_order_minor: input.minOrderMinor,
    delivery_fee_minor: input.deliveryFeeMinor,
    free_delivery_minor: input.freeDeliveryMinor === null ? "" : (input.freeDeliveryMinor ?? ""),
    eta_minutes: input.etaMinutes,
    priority: input.priority ?? 0,
    is_active: input.isActive ?? true,
  };

  if (input.kind === "circle") {
    payload.center_lat = input.centerLat ?? null;
    payload.center_lng = input.centerLng ?? null;
    payload.radius_m = input.radiusM ?? null;
  } else {
    payload.polygon = (input.polygon ?? []).map((point) => [point.lat, point.lng]);
  }

  const { data, error } = await admin.rpc("delivery_zone_save", { p: payload });
  if (error) return { ok: false, error: error.message.includes("zone not found") ? "not_found" : "save_failed" };

  const row = data as { id: string };
  return { ok: true, id: row.id };
}

export async function removeDeliveryZone(tenantId: string, id: string): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("delivery_zone_remove", { p: { tenant_id: tenantId, id } });
  if (error) return { ok: false, error: "remove_failed" };
  return { ok: true };
}

export async function quoteDeliveryZone(input: {
  tenantId: string;
  branchId: string;
  lat: number;
  lng: number;
  subtotalMinor: number;
}): Promise<RemoteQuote | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("delivery_zone_quote", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      lat: input.lat,
      lng: input.lng,
      subtotal_minor: input.subtotalMinor,
    },
  });

  if (error || !data) return null;

  const raw = data as {
    in_zone: boolean;
    zone_id?: string | null;
    zone_name?: string | null;
    fee_minor?: number;
    list_fee_minor?: number;
    min_order_minor?: number;
    meets_minimum?: boolean;
    free_delivery_minor?: number | null;
    eta_minutes?: number;
    distance_m?: number | null;
  };

  return {
    inZone: Boolean(raw.in_zone),
    zoneId: raw.zone_id ?? null,
    zoneName: raw.zone_name ?? null,
    feeMinor: Number(raw.fee_minor ?? 0),
    listFeeMinor: Number(raw.list_fee_minor ?? 0),
    minOrderMinor: Number(raw.min_order_minor ?? 0),
    meetsMinimum: Boolean(raw.meets_minimum),
    freeDeliveryMinor: raw.free_delivery_minor === null || raw.free_delivery_minor === undefined
      ? null
      : Number(raw.free_delivery_minor),
    etaMinutes: Number(raw.eta_minutes ?? 0),
    distanceM: raw.distance_m === null || raw.distance_m === undefined ? null : Number(raw.distance_m),
  };
}

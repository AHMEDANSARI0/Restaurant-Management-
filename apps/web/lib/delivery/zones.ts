export const ZONE_KINDS = ["circle", "polygon"] as const;

export type ZoneKind = (typeof ZONE_KINDS)[number];

export type Point = { lat: number; lng: number };

export type DeliveryZone = {
  id: string;
  name: string;
  kind: ZoneKind;
  centerLat: number | null;
  centerLng: number | null;
  radiusM: number | null;
  polygon: Point[] | null;
  minOrderMinor: number;
  deliveryFeeMinor: number;
  freeDeliveryMinor: number | null;
  etaMinutes: number;
  priority: number;
  isActive: boolean;
};

export type QuoteResult = {
  inZone: boolean;
  zone: DeliveryZone | null;
  feeMinor: number;
  listFeeMinor: number;
  meetsMinimum: boolean;
  minOrderMinor: number;
  etaMinutes: number;
  distanceM: number | null;
  freeDelivery: boolean;
  subtotalMinor: number;
};

export const MAX_POLYGON_POINTS = 40;
export const MIN_RADIUS_M = 100;
export const MAX_RADIUS_M = 50_000;

export function isZoneKind(value: string): value is ZoneKind {
  return (ZONE_KINDS as readonly string[]).includes(value);
}

export function isLocation(value: unknown): value is Point {
  if (!value || typeof value !== "object") return false;
  const { lat, lng } = value as Point;
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function distanceMeters(a: Point, b: Point): number {
  const earthRadius = 6_371_000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLat = toRad(b.lat - a.lat);
  const deltaLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(deltaLng / 2) ** 2;

  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  if (polygon.length < 3) return false;

  let inside = false;
  let j = polygon.length - 1;

  for (let i = 0; i < polygon.length; i += 1) {
    const current = polygon[i];
    const previous = polygon[j];

    if (
      current.lng > point.lng !== previous.lng > point.lng &&
      point.lat <
        ((previous.lat - current.lat) * (point.lng - current.lng)) / (previous.lng - current.lng) +
          current.lat
    ) {
      inside = !inside;
    }

    j = i;
  }

  return inside;
}

export function zoneCovers(zone: DeliveryZone, point: Point): boolean {
  if (!zone.isActive) return false;

  if (zone.kind === "circle") {
    if (zone.centerLat === null || zone.centerLng === null || zone.radiusM === null) return false;
    return distanceMeters(point, { lat: zone.centerLat, lng: zone.centerLng }) <= zone.radiusM;
  }

  if (!zone.polygon || zone.polygon.length < 3) return false;
  return pointInPolygon(point, zone.polygon);
}

export function pickZone(
  zones: readonly DeliveryZone[],
  point: Point,
): { zone: DeliveryZone; distanceM: number | null } | null {
  const matches = zones
    .filter((zone) => zoneCovers(zone, point))
    .map((zone) => ({
      zone,
      distanceM:
        zone.kind === "circle" && zone.centerLat !== null && zone.centerLng !== null
          ? distanceMeters(point, { lat: zone.centerLat, lng: zone.centerLng })
          : null,
    }));

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    if (b.zone.priority !== a.zone.priority) return b.zone.priority - a.zone.priority;
    const distanceA = a.distanceM ?? 0;
    const distanceB = b.distanceM ?? 0;
    if (distanceA !== distanceB) return distanceA - distanceB;
    return a.zone.deliveryFeeMinor - b.zone.deliveryFeeMinor;
  });

  return matches[0];
}

export function quoteDelivery(input: {
  zones: readonly DeliveryZone[];
  lat: number;
  lng: number;
  subtotalMinor: number;
}): QuoteResult {
  const subtotalMinor = Math.max(0, Math.round(input.subtotalMinor));
  const match = pickZone(input.zones, { lat: input.lat, lng: input.lng });

  if (!match) {
    return {
      inZone: false,
      zone: null,
      feeMinor: 0,
      listFeeMinor: 0,
      meetsMinimum: false,
      minOrderMinor: 0,
      etaMinutes: 0,
      distanceM: null,
      freeDelivery: false,
      subtotalMinor,
    };
  }

  const { zone, distanceM } = match;
  const freeDelivery = zone.freeDeliveryMinor !== null && subtotalMinor >= zone.freeDeliveryMinor;

  return {
    inZone: true,
    zone,
    feeMinor: freeDelivery ? 0 : zone.deliveryFeeMinor,
    listFeeMinor: zone.deliveryFeeMinor,
    meetsMinimum: subtotalMinor >= zone.minOrderMinor,
    minOrderMinor: zone.minOrderMinor,
    etaMinutes: zone.etaMinutes,
    distanceM: distanceM === null ? null : Math.round(distanceM),
    freeDelivery,
    subtotalMinor,
  };
}

export function parsePolygonText(text: string): { points: Point[]; problems: string[] } {
  const points: Point[] = [];
  const problems: string[] = [];

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (const [index, line] of lines.entries()) {
    const parts = line.split(/[,;\s]+/).filter(Boolean).map(Number);
    if (parts.length !== 2 || parts.some((value) => !Number.isFinite(value))) {
      problems.push(`line ${index + 1}`);
      continue;
    }

    const point = { lat: parts[0], lng: parts[1] };
    if (!isLocation(point)) {
      problems.push(`line ${index + 1}`);
      continue;
    }

    points.push(point);
  }

  if (points.length < 3) problems.push("points");
  if (points.length > MAX_POLYGON_POINTS) problems.push("too_many");

  return { points, problems };
}

export function polygonToText(polygon: readonly Point[] | null): string {
  if (!polygon) return "";
  return polygon.map((point) => `${point.lat}, ${point.lng}`).join("\n");
}

export type ZoneInput = {
  name: string;
  kind: ZoneKind;
  centerLat?: number | null;
  centerLng?: number | null;
  radiusM?: number | null;
  polygon?: Point[] | null;
  minOrderMinor: number;
  deliveryFeeMinor: number;
  freeDeliveryMinor?: number | null;
  etaMinutes: number;
  priority?: number;
  isActive?: boolean;
};

export function zoneIssues(input: ZoneInput & { polygonProblems?: string[] }): string[] {
  const issues: string[] = [];

  if (input.name.trim().length < 2 || input.name.trim().length > 60) issues.push("name");

  if (input.kind === "circle") {
    if (!isLocation({ lat: input.centerLat ?? NaN, lng: input.centerLng ?? NaN })) issues.push("center");
    const radius = input.radiusM ?? 0;
    if (!Number.isFinite(radius) || radius < MIN_RADIUS_M || radius > MAX_RADIUS_M) issues.push("radius");
  } else if (!input.polygon || input.polygon.length < 3) {
    issues.push("polygon");
  } else if (input.polygon.length > MAX_POLYGON_POINTS) {
    issues.push("polygon");
  } else if (input.polygon.some((point) => !isLocation(point))) {
    issues.push("polygon");
  }

  if (!Number.isFinite(input.deliveryFeeMinor) || input.deliveryFeeMinor < 0) issues.push("fee");
  if (!Number.isFinite(input.minOrderMinor) || input.minOrderMinor < 0) issues.push("minimum");
  if (input.freeDeliveryMinor !== null && input.freeDeliveryMinor !== undefined) {
    if (!Number.isFinite(input.freeDeliveryMinor) || input.freeDeliveryMinor < input.minOrderMinor) {
      issues.push("free_delivery");
    }
  }
  if (!Number.isFinite(input.etaMinutes) || input.etaMinutes < 5 || input.etaMinutes > 240) {
    issues.push("eta");
  }

  return issues;
}

export function zoneShapeText(zone: DeliveryZone): string {
  if (zone.kind === "circle") {
    const km = (zone.radiusM ?? 0) / 1000;
    return `${km.toFixed(km < 1 ? 1 : 0)} km`;
  }
  return `${zone.polygon?.length ?? 0} points`;
}

export function etaText(minutes: number): string {
  return `${Math.max(0, Math.round(minutes))} min`;
}

export function mapLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function summarizeZones(
  zones: readonly DeliveryZone[],
): { total: number; active: number; cheapestFeeMinor: number | null; fastestEtaMinutes: number | null } {
  const active = zones.filter((zone) => zone.isActive);

  return {
    total: zones.length,
    active: active.length,
    cheapestFeeMinor: active.length === 0 ? null : Math.min(...active.map((zone) => zone.deliveryFeeMinor)),
    fastestEtaMinutes: active.length === 0 ? null : Math.min(...active.map((zone) => zone.etaMinutes)),
  };
}

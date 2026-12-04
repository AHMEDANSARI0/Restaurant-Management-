import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_POLYGON_POINTS,
  distanceMeters,
  etaText,
  isLocation,
  isZoneKind,
  mapLink,
  parsePolygonText,
  pickZone,
  pointInPolygon,
  polygonToText,
  quoteDelivery,
  summarizeZones,
  zoneCovers,
  zoneIssues,
  zoneShapeText,
  type DeliveryZone,
} from "../../apps/web/lib/delivery/zones";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function zone(overrides: Partial<DeliveryZone> = {}): DeliveryZone {
  return {
    id: "z1",
    name: "City centre",
    kind: "circle",
    centerLat: 24.8607,
    centerLng: 67.0011,
    radiusM: 5000,
    polygon: null,
    minOrderMinor: 50_000,
    deliveryFeeMinor: 10_000,
    freeDeliveryMinor: 300_000,
    etaMinutes: 30,
    priority: 0,
    isActive: true,
    ...overrides,
  };
}

const SQUARE = [
  { lat: 24.85, lng: 66.99 },
  { lat: 24.87, lng: 66.99 },
  { lat: 24.87, lng: 67.02 },
  { lat: 24.85, lng: 67.02 },
];

describe("location helpers", () => {
  it("recognises zone kinds", () => {
    expect(isZoneKind("circle")).toBe(true);
    expect(isZoneKind("polygon")).toBe(true);
    expect(isZoneKind("triangle")).toBe(false);
  });

  it("accepts only real coordinates", () => {
    expect(isLocation({ lat: 24.86, lng: 67.0 })).toBe(true);
    expect(isLocation({ lat: 200, lng: 67 })).toBe(false);
    expect(isLocation({ lat: 24.86, lng: 400 })).toBe(false);
    expect(isLocation({ lat: Number.NaN, lng: 67 })).toBe(false);
    expect(isLocation(null)).toBe(false);
  });

  it("measures distance in metres", () => {
    const centre = { lat: 24.8607, lng: 67.0011 };
    expect(distanceMeters(centre, centre)).toBe(0);
    expect(distanceMeters(centre, { lat: 24.8707, lng: 67.0011 })).toBeGreaterThan(1100);
    expect(distanceMeters(centre, { lat: 24.8707, lng: 67.0011 })).toBeLessThan(1120);
    expect(distanceMeters(centre, { lat: 24.8607, lng: 67.0111 })).toBeGreaterThan(1000);
  });

  it("is symmetric", () => {
    const a = { lat: 24.86, lng: 67.0 };
    const b = { lat: 24.95, lng: 67.2 };
    expect(Math.abs(distanceMeters(a, b) - distanceMeters(b, a))).toBeLessThan(0.001);
  });
});

describe("polygon coverage", () => {
  it("finds a point inside", () => {
    expect(pointInPolygon({ lat: 24.86, lng: 67.0 }, SQUARE)).toBe(true);
  });

  it("rejects a point outside", () => {
    expect(pointInPolygon({ lat: 24.9, lng: 67.05 }, SQUARE)).toBe(false);
    expect(pointInPolygon({ lat: 24.84, lng: 67.0 }, SQUARE)).toBe(false);
  });

  it("rejects a shape with fewer than three points", () => {
    expect(pointInPolygon({ lat: 24.86, lng: 67.0 }, SQUARE.slice(0, 2))).toBe(false);
  });
});

describe("zone coverage", () => {
  it("covers inside a circle", () => {
    expect(zoneCovers(zone(), { lat: 24.865, lng: 67.005 })).toBe(true);
    expect(zoneCovers(zone(), { lat: 24.95, lng: 67.2 })).toBe(false);
  });

  it("never covers when the zone is closed", () => {
    expect(zoneCovers(zone({ isActive: false }), { lat: 24.865, lng: 67.005 })).toBe(false);
  });

  it("covers inside a polygon", () => {
    expect(zoneCovers(zone({ kind: "polygon", polygon: SQUARE }), { lat: 24.86, lng: 67.0 })).toBe(true);
    expect(zoneCovers(zone({ kind: "polygon", polygon: SQUARE }), { lat: 25.1, lng: 68.0 })).toBe(false);
  });

  it("stays empty when coordinates are missing", () => {
    expect(zoneCovers(zone({ centerLat: null, centerLng: null }), { lat: 24.86, lng: 67.0 })).toBe(false);
    expect(zoneCovers(zone({ kind: "polygon", polygon: null }), { lat: 24.86, lng: 67.0 })).toBe(false);
  });
});

describe("choosing a zone", () => {
  it("prefers the higher priority", () => {
    const match = pickZone(
      [zone(), zone({ id: "z2", name: "Prime", radiusM: 2000, priority: 5 })],
      { lat: 24.861, lng: 67.0012 },
    );
    expect(match?.zone.name).toBe("Prime");
  });

  it("prefers the nearer circle when priorities match", () => {
    const match = pickZone(
      [
        zone({ id: "far", centerLat: 24.87, centerLng: 67.02, radiusM: 9000, deliveryFeeMinor: 1000 }),
        zone({ id: "near", centerLat: 24.8608, centerLng: 67.0012, radiusM: 3000, deliveryFeeMinor: 5000 }),
      ],
      { lat: 24.861, lng: 67.0012 },
    );
    expect(match?.zone.id).toBe("near");
  });

  it("picks the cheaper fee when two zones are equally near", () => {
    const match = pickZone(
      [
        zone({ id: "dear", deliveryFeeMinor: 9000 }),
        zone({ id: "cheap", deliveryFeeMinor: 2000 }),
      ],
      { lat: 24.861, lng: 67.0012 },
    );
    expect(match?.zone.id).toBe("cheap");
  });

  it("returns nothing outside every zone", () => {
    expect(pickZone([zone()], { lat: 25.2, lng: 68.4 })).toBeNull();
  });

  it("reports the distance for circles", () => {
    const match = pickZone([zone()], { lat: 24.865, lng: 67.005 });
    expect(match?.distanceM).toBeGreaterThan(0);
    expect(match?.distanceM).toBeLessThan(1000);
  });
});

describe("delivery quote", () => {
  it("charges the zone fee inside", () => {
    const quote = quoteDelivery({ zones: [zone()], lat: 24.865, lng: 67.005, subtotalMinor: 100_000 });
    expect(quote.inZone).toBe(true);
    expect(quote.feeMinor).toBe(10_000);
    expect(quote.meetsMinimum).toBe(true);
    expect(quote.etaMinutes).toBe(30);
    expect(quote.freeDelivery).toBe(false);
  });

  it("drops the fee after the free delivery limit", () => {
    const quote = quoteDelivery({ zones: [zone()], lat: 24.865, lng: 67.005, subtotalMinor: 400_000 });
    expect(quote.feeMinor).toBe(0);
    expect(quote.listFeeMinor).toBe(10_000);
    expect(quote.freeDelivery).toBe(true);
  });

  it("keeps the fee when the limit is null", () => {
    const quote = quoteDelivery({
      zones: [zone({ freeDeliveryMinor: null })],
      lat: 24.865,
      lng: 67.005,
      subtotalMinor: 900_000,
    });
    expect(quote.feeMinor).toBe(10_000);
  });

  it("flags a subtotal below the minimum", () => {
    const quote = quoteDelivery({ zones: [zone()], lat: 24.865, lng: 67.005, subtotalMinor: 20_000 });
    expect(quote.inZone).toBe(true);
    expect(quote.meetsMinimum).toBe(false);
    expect(quote.minOrderMinor).toBe(50_000);
  });

  it("returns an empty quote outside every zone", () => {
    const quote = quoteDelivery({ zones: [zone()], lat: 25.2, lng: 68.4, subtotalMinor: 100_000 });
    expect(quote.inZone).toBe(false);
    expect(quote.zone).toBeNull();
    expect(quote.feeMinor).toBe(0);
    expect(quote.meetsMinimum).toBe(false);
  });

  it("never trusts a negative subtotal", () => {
    const quote = quoteDelivery({ zones: [zone()], lat: 24.865, lng: 67.005, subtotalMinor: -500 });
    expect(quote.subtotalMinor).toBe(0);
  });
});

describe("polygon text", () => {
  it("reads one point per line", () => {
    const parsed = parsePolygonText("24.85, 66.99\n24.87, 66.99\n24.87, 67.02");
    expect(parsed.points).toEqual([
      { lat: 24.85, lng: 66.99 },
      { lat: 24.87, lng: 66.99 },
      { lat: 24.87, lng: 67.02 },
    ]);
    expect(parsed.problems).toEqual([]);
  });

  it("accepts semicolons and extra spaces", () => {
    const parsed = parsePolygonText("24.85;66.99\n  24.87   66.99\n24.87 67.02");
    expect(parsed.points.length).toBe(3);
    expect(parsed.problems).toEqual([]);
  });

  it("reports broken lines", () => {
    const parsed = parsePolygonText("24.85, 66.99\nthis is not a point\n24.87, 67.02");
    expect(parsed.points.length).toBe(2);
    expect(parsed.problems).toContain("line 2");
  });

  it("reports out of range coordinates", () => {
    const parsed = parsePolygonText("240, 66.99\n24.87, 66.99\n24.87, 67.02");
    expect(parsed.problems).toContain("line 1");
  });

  it("needs at least three points", () => {
    expect(parsePolygonText("24.85, 66.99\n24.87, 66.99").problems).toContain("points");
  });

  it("caps the point count", () => {
    const many = Array.from({ length: MAX_POLYGON_POINTS + 2 }, (_, index) => `24.${850 + index}, 66.99`).join("\n");
    expect(parsePolygonText(many).problems).toContain("too_many");
  });

  it("writes the polygon back out", () => {
    const text = polygonToText([
      { lat: 24.85, lng: 66.99 },
      { lat: 24.87, lng: 67.02 },
    ]);
    expect(text).toBe("24.85, 66.99\n24.87, 67.02");
    expect(polygonToText(null)).toBe("");
  });
});

describe("zone validation", () => {
  const base = {
    name: "City centre",
    kind: "circle" as const,
    centerLat: 24.8607,
    centerLng: 67.0011,
    radiusM: 5000,
    minOrderMinor: 0,
    deliveryFeeMinor: 10_000,
    freeDeliveryMinor: null,
    etaMinutes: 30,
  };

  it("passes a sane circle", () => {
    expect(zoneIssues(base)).toEqual([]);
  });

  it("wants a name", () => {
    expect(zoneIssues({ ...base, name: "a" })).toContain("name");
    expect(zoneIssues({ ...base, name: "x".repeat(80) })).toContain("name");
  });

  it("bounds the radius", () => {
    expect(zoneIssues({ ...base, radiusM: 50 })).toContain("radius");
    expect(zoneIssues({ ...base, radiusM: 900_000 })).toContain("radius");
  });

  it("wants a centre", () => {
    expect(zoneIssues({ ...base, centerLat: null })).toContain("center");
    expect(zoneIssues({ ...base, centerLng: 500 })).toContain("center");
  });

  it("wants a real polygon", () => {
    expect(zoneIssues({ ...base, kind: "polygon", polygon: null })).toContain("polygon");
    expect(zoneIssues({ ...base, kind: "polygon", polygon: SQUARE.slice(0, 2) })).toContain("polygon");
    expect(zoneIssues({ ...base, kind: "polygon", polygon: SQUARE })).toEqual([]);
  });

  it("rejects negative money", () => {
    expect(zoneIssues({ ...base, deliveryFeeMinor: -1 })).toContain("fee");
    expect(zoneIssues({ ...base, minOrderMinor: -1 })).toContain("minimum");
  });

  it("keeps free delivery above the minimum", () => {
    expect(zoneIssues({ ...base, minOrderMinor: 50_000, freeDeliveryMinor: 40_000 })).toContain("free_delivery");
    expect(zoneIssues({ ...base, minOrderMinor: 50_000, freeDeliveryMinor: 60_000 })).toEqual([]);
  });

  it("bounds the delivery time", () => {
    expect(zoneIssues({ ...base, etaMinutes: 2 })).toContain("eta");
    expect(zoneIssues({ ...base, etaMinutes: 500 })).toContain("eta");
  });
});

describe("zone summaries", () => {
  it("describes the shape", () => {
    expect(zoneShapeText(zone({ radiusM: 3000 }))).toBe("3 km");
    expect(zoneShapeText(zone({ radiusM: 500 }))).toBe("0.5 km");
    expect(zoneShapeText(zone({ kind: "polygon", polygon: SQUARE }))).toBe("4 points");
  });

  it("counts open zones and finds the best numbers", () => {
    const summary = summarizeZones([
      zone(),
      zone({ id: "z2", deliveryFeeMinor: 5000, etaMinutes: 20 }),
      zone({ id: "z3", isActive: false, deliveryFeeMinor: 1, etaMinutes: 5 }),
    ]);

    expect(summary.total).toBe(3);
    expect(summary.active).toBe(2);
    expect(summary.cheapestFeeMinor).toBe(5000);
    expect(summary.fastestEtaMinutes).toBe(20);
    expect(summarizeZones([]).cheapestFeeMinor).toBeNull();
  });

  it("formats eta and the map link", () => {
    expect(etaText(29.6)).toBe("30 min");
    expect(etaText(-5)).toBe("0 min");
    expect(mapLink(24.8607, 67.0011)).toBe("https://www.google.com/maps?q=24.860700,67.001100");
  });
});

describe("Phase 42 wiring", () => {
  it("ships the zones migration with its own header", () => {
    const sql = read("supabase/migrations/0027_delivery_zones.sql");
    expect(sql.split("\n")[0]).toBe("-- 0027_delivery_zones.sql");
    expect(sql).toContain("create table if not exists public.delivery_zones");
    expect(sql).toContain("delivery_zone_quote");
    expect(sql).toContain("delivery_in_polygon");
    expect(sql).toContain("delivery_distance_m");
  });

  it("checks the zone in the database, not in the browser", () => {
    const sql = read("supabase/migrations/0027_delivery_zones.sql");
    expect(sql).toContain("we do not deliver to this location");
    expect(sql).toContain("below the minimum order for this area");
    expect(sql).toContain("delivery fee does not match this area");
  });

  it("adds the migration to the combined order", () => {
    expect(read("scripts/combine-migrations.mjs")).toContain('"0027_delivery_zones.sql"');
  });

  it("offers delivery in the public checkout", () => {
    const checkout = read("apps/web/components/public/menu-ordering.tsx");
    expect(checkout).toContain('"delivery"');
    expect(checkout).toContain("/api/public/delivery-quote");
    expect(checkout).toContain("deliveryFee");
  });

  it("has a quote endpoint and a zones screen", () => {
    expect(read("apps/web/app/api/public/delivery-quote/route.ts")).toContain("quoteDeliveryZone");
    expect(read("apps/web/app/(admin)/admin/delivery/zones/page.tsx")).toContain("quoteDelivery");
    expect(read("apps/web/lib/audit/data.ts")).toContain('"delivery.zone_created"');
  });
});

import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { loadDeliveryZones } from "@/lib/delivery/zones-data";
import {
  MAX_POLYGON_POINTS,
  mapLink,
  polygonToText,
  quoteDelivery,
  summarizeZones,
  zoneShapeText,
} from "@/lib/delivery/zones";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icon } from "@/components/icons";
import { removeZoneAction, saveZoneAction } from "./actions";

export const dynamic = "force-dynamic";

const FIELD = "mt-1 h-11 w-full rounded-md border bg-background px-2 text-sm";

const ERROR_TEXT: Record<string, string> = {
  name: "Zone needs a name (2 to 60 letters)",
  center: "Centre needs a latitude and a longitude",
  radius: "Radius must be between 100 and 50000 metres",
  polygon: "Polygon needs 3 to 40 points, one latitude,longitude per line",
  fee: "Delivery fee cannot be negative",
  minimum: "Minimum order cannot be negative",
  free_delivery: "Free delivery limit must be at least the minimum order",
  eta: "Delivery time must be between 5 and 240 minutes",
  not_found: "That zone no longer exists",
  save_failed: "Zone was not saved — try again",
  remove_failed: "Zone was not removed — try again",
};

function zoneFormFields(tr: (source: string) => string, defaults?: {
  name: string;
  minOrder: number;
  fee: number;
  freeDelivery: number | null;
  eta: number;
  priority: number;
  isActive: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div>
        <Label>{tr("Zone name")}</Label>
        <Input name="name" defaultValue={defaults?.name ?? ""} maxLength={60} required />
      </div>
      <div>
        <Label>{tr("Delivery fee")}</Label>
        <Input name="fee" inputMode="numeric" defaultValue={String(defaults?.fee ?? 0)} />
      </div>
      <div>
        <Label>{tr("Minimum order")}</Label>
        <Input name="minOrder" inputMode="numeric" defaultValue={String(defaults?.minOrder ?? 0)} />
      </div>
      <div>
        <Label>{tr("Free delivery above")}</Label>
        <Input
          name="freeDelivery"
          inputMode="numeric"
          defaultValue={defaults?.freeDelivery === null || defaults?.freeDelivery === undefined ? "" : String(defaults.freeDelivery)}
        />
      </div>
      <div>
        <Label>{tr("Delivery time (minutes)")}</Label>
        <Input name="eta" inputMode="numeric" defaultValue={String(defaults?.eta ?? 35)} />
      </div>
      <div>
        <Label>{tr("Priority")}</Label>
        <Input name="priority" inputMode="numeric" defaultValue={String(defaults?.priority ?? 0)} />
      </div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="isActive" value="1" defaultChecked={defaults?.isActive ?? true} />
        {tr("Open for orders")}
      </label>
    </div>
  );
}

export default async function DeliveryZonesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; lat?: string; lng?: string; subtotal?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/delivery/zones");

  const zones = await loadDeliveryZones(scope.tenantId, scope.branchId);
  const summary = summarizeZones(zones);
  const money = (minor: number) => formatMoney(minor, 2);

  const testLat = Number(params.lat ?? "");
  const testLng = Number(params.lng ?? "");
  const testSubtotal = Number(params.subtotal ?? "");
  const hasTest =
    params.lat !== undefined &&
    params.lng !== undefined &&
    Number.isFinite(testLat) &&
    Number.isFinite(testLng) &&
    testLat >= -90 &&
    testLat <= 90 &&
    testLng >= -180 &&
    testLng <= 180;

  const quote = hasTest
    ? quoteDelivery({
        zones,
        lat: testLat,
        lng: testLng,
        subtotalMinor: Number.isFinite(testSubtotal) ? Math.max(0, testSubtotal) : 0,
      })
    : null;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="truck" title={tr("Delivery zones")} hint={tr("Kahan tak delivery, kitna charge aur kitni der")} />

      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERROR_TEXT[params.error] ?? "That did not work. Try again.")}
        </p>
      ) : null}

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Saved")}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">
          {summary.total} {tr("zones")}
        </Badge>
        <Badge variant="outline">
          {summary.active} {tr("open")}
        </Badge>
        {summary.cheapestFeeMinor !== null ? (
          <Badge variant="outline">
            {tr("From")} {money(summary.cheapestFeeMinor)}
          </Badge>
        ) : null}
        {summary.fastestEtaMinutes !== null ? (
          <Badge variant="outline">
            ~{summary.fastestEtaMinutes} min
          </Badge>
        ) : null}
        <a className="ms-auto text-xs underline" href="/admin/delivery">
          {tr("Delivery board")}
        </a>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Check an address")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <form action="/admin/delivery/zones" method="get" className="grid gap-2 sm:grid-cols-4">
            <div>
              <Label htmlFor="test-lat">{tr("Latitude")}</Label>
              <Input id="test-lat" name="lat" defaultValue={params.lat ?? ""} placeholder="24.8607" />
            </div>
            <div>
              <Label htmlFor="test-lng">{tr("Longitude")}</Label>
              <Input id="test-lng" name="lng" defaultValue={params.lng ?? ""} placeholder="67.0011" />
            </div>
            <div>
              <Label htmlFor="test-subtotal">{tr("Order amount")}</Label>
              <Input id="test-subtotal" name="subtotal" defaultValue={params.subtotal ?? "0"} inputMode="numeric" />
            </div>
            <div className="flex items-end">
              <Button type="submit" variant="outline" className="w-full">
                {tr("Check")}
              </Button>
            </div>
          </form>

          {quote ? (
            quote.inZone && quote.zone ? (
              <div className="rounded-md border p-3 text-sm">
                <p className="font-medium">
                  {quote.zone.name} · {zoneShapeText(quote.zone)}
                </p>
                <div className="mt-1 flex flex-wrap gap-4">
                  <span>
                    {tr("Delivery fee")}: {quote.feeMinor === 0 ? tr("Free") : money(quote.feeMinor)}
                  </span>
                  <span>
                    {tr("Delivery time")}: ~{quote.etaMinutes} min
                  </span>
                  {quote.distanceM !== null ? <span>{quote.distanceM} m</span> : null}
                  <span>
                    {quote.meetsMinimum ? tr("Minimum met") : tr("Minimum order {amount}", { amount: money(quote.minOrderMinor) })}
                  </span>
                </div>
              </div>
            ) : (
              <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                {tr("No zone covers this location — orders will be refused")}
              </p>
            )
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Zones")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {zones.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tr("No zone yet — without a zone delivery orders cannot be placed")}
            </p>
          ) : null}

          {zones.map((zone) => (
            <div key={zone.id} className="rounded-md border">
              <div className="flex flex-wrap items-center gap-2 p-2 text-sm">
                <Icon name="truck" className="size-4 text-muted-foreground" />
                <span className="font-medium">{zone.name}</span>
                <Badge variant="outline">{zone.kind === "circle" ? tr("Circle") : tr("Polygon")}</Badge>
                <Badge variant="outline">{zoneShapeText(zone)}</Badge>
                <span className="text-muted-foreground">
                  {zone.deliveryFeeMinor === 0 ? tr("Free") : money(zone.deliveryFeeMinor)} · ~{zone.etaMinutes} min
                </span>
                {zone.minOrderMinor > 0 ? (
                  <span className="text-muted-foreground">
                    {tr("Min")} {money(zone.minOrderMinor)}
                  </span>
                ) : null}
                {!zone.isActive ? <Badge variant="secondary">{tr("Closed")}</Badge> : null}
                {zone.priority !== 0 ? <Badge variant="outline">P{zone.priority}</Badge> : null}
                <div className="ms-auto flex items-center gap-1">
                  {zone.kind === "circle" && zone.centerLat !== null && zone.centerLng !== null ? (
                    <a
                      className="text-xs underline"
                      href={mapLink(zone.centerLat, zone.centerLng)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {tr("Map")}
                    </a>
                  ) : null}
                  <form action={removeZoneAction}>
                    <input type="hidden" name="id" value={zone.id} />
                    <Button type="submit" variant="outline" size="sm">
                      {tr("Remove")}
                    </Button>
                  </form>
                </div>
              </div>

              <details className="border-t p-2">
                <summary className="cursor-pointer text-sm text-muted-foreground">{tr("Edit")}</summary>
                <form action={saveZoneAction} className="mt-2 grid gap-2">
                  <input type="hidden" name="id" value={zone.id} />
                  <input type="hidden" name="kind" value={zone.kind} />

                  {zoneFormFields(tr, {
                    name: zone.name,
                    minOrder: zone.minOrderMinor,
                    fee: zone.deliveryFeeMinor,
                    freeDelivery: zone.freeDeliveryMinor,
                    eta: zone.etaMinutes,
                    priority: zone.priority,
                    isActive: zone.isActive,
                  })}

                  {zone.kind === "circle" ? (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <div>
                        <Label>{tr("Latitude")}</Label>
                        <Input name="centerLat" defaultValue={String(zone.centerLat ?? "")} />
                      </div>
                      <div>
                        <Label>{tr("Longitude")}</Label>
                        <Input name="centerLng" defaultValue={String(zone.centerLng ?? "")} />
                      </div>
                      <div>
                        <Label>{tr("Radius (metres)")}</Label>
                        <Input name="radiusM" defaultValue={String(zone.radiusM ?? "")} inputMode="numeric" />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <Label>{tr("Points (latitude, longitude)")}</Label>
                      <textarea
                        name="points"
                        defaultValue={polygonToText(zone.polygon)}
                        className="mt-1 min-h-[110px] w-full rounded-md border bg-background p-2 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <Button type="submit">{tr("Save")}</Button>
                  </div>
                </form>
              </details>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Add a zone")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">{tr("Circle zone")}</summary>
            <form action={saveZoneAction} className="mt-3 grid gap-2">
              <input type="hidden" name="kind" value="circle" />
              {zoneFormFields(tr)}
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <Label>{tr("Latitude")}</Label>
                  <Input name="centerLat" placeholder="24.8607" required />
                </div>
                <div>
                  <Label>{tr("Longitude")}</Label>
                  <Input name="centerLng" placeholder="67.0011" required />
                </div>
                <div>
                  <Label>{tr("Radius (metres)")}</Label>
                  <Input name="radiusM" defaultValue="3000" inputMode="numeric" required />
                </div>
              </div>
              <div>
                <Button type="submit">{tr("Save")}</Button>
              </div>
            </form>
          </details>

          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">{tr("Polygon zone")}</summary>
            <form action={saveZoneAction} className="mt-3 grid gap-2">
              <input type="hidden" name="kind" value="polygon" />
              {zoneFormFields(tr)}
              <div>
                <Label>
                  {tr("Points (latitude, longitude)")} · {MAX_POLYGON_POINTS} {tr("max")}
                </Label>
                <textarea
                  name="points"
                  placeholder={"24.8607, 67.0011\n24.8700, 67.0300\n24.8400, 67.0400"}
                  className="mt-1 min-h-[130px] w-full rounded-md border bg-background p-2 text-sm"
                />
              </div>
              <div>
                <Button type="submit">{tr("Save")}</Button>
              </div>
            </form>
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

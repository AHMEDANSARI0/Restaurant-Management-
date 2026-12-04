import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { loadDeliveryBoard, listRiders, countOpen } from "@/lib/delivery/data";
import { ageText, etaText, riderLink, statusLabelKey, summarizeRiders } from "@/lib/delivery/runs";
import { orderMessage, waLink } from "@/lib/whatsapp/messages";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { assignRiderAction, setRunStatusAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Phase 37 — delivery board: kaun gaya, kahan hai, kitni der.
 *
 * Pehle delivery order POS par baki orders jaisa hi dikhta tha — pata, rider,
 * halat kahin nahi. Yahan aik jagah: rider assign karein, link bhejein,
 * aur (zaroorat par) khud halat badlein.
 */
export default async function DeliveryPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/delivery");

  const board = await loadDeliveryBoard(scope.tenantId, scope.branchId, todayISO());
  const riders = await listRiders(scope.tenantId, scope.branchId);

  const headerList = await headers();
  const host = headerList.get("host") ?? "localhost:3000";
  const proto = headerList.get("x-forwarded-proto") ?? "http";
  const baseUrl = `${proto}://${host}`;

  const open = countOpen(board);
  const load = summarizeRiders(
    board
      .filter((row) => row.status)
      .map((row) => ({
        riderId: row.riderId,
        riderName: row.riderName ?? "—",
        status: row.status!,
        assignedAt: row.assignedAt ?? row.createdAt,
        deliveredAt: null,
      })),
  );

  return (
    <div className="space-y-4">
      <PageIntro icon="truck" title={tr("Delivery")} hint={tr("Rider ko order, pata aur halat")} />

      <div className="flex flex-wrap gap-2">
        <a
          href="/admin/delivery/zones"
          className="inline-flex min-h-[44px] items-center rounded-md border bg-card px-3 text-sm"
        >
          {tr("Delivery zones")}
        </a>
      </div>

      {params.error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr("Kaam nahi hua — dobara koshish karein")}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-3">
            <p className="text-xs text-muted-foreground">{tr("Aaj ke delivery")}</p>
            <p className="font-heading text-2xl font-semibold">{board.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-xs text-muted-foreground">{tr("Raaste mein")}</p>
            <p className="font-heading text-2xl font-semibold">{open}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-xs text-muted-foreground">{tr("Riders")}</p>
            <p className="font-heading text-2xl font-semibold">{riders.length}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Aaj ke delivery")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {board.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {tr("Aaj koi delivery order nahi")}
            </p>
          ) : null}

          {board.map((row) => {
            const track = row.token ? riderLink(baseUrl, row.token) : null;
            const wa = row.customerPhone
              ? waLink(
                  row.customerPhone,
                  orderMessage({
                    orderNumber: row.orderNumber,
                    status: row.status === "delivered" ? "delivered" : "out_for_delivery",
                    totalMinor: row.totalMinor,
                    baseUrl,
                    trackToken: row.token,
                  }),
                )
              : null;

            return (
              <div key={row.orderId} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-heading text-sm font-semibold">#{row.orderNumber}</span>
                  {row.status ? (
                    <Badge variant={row.status === "delivered" ? "secondary" : "outline"}>
                      {tr(statusLabelKey(row.status))}
                    </Badge>
                  ) : (
                    <Badge variant="outline">{tr("Rider nahi")}</Badge>
                  )}
                  {row.status ? (
                    <span className="text-xs text-muted-foreground">
                      {tr("Kitni der")}: {ageText(row.assignedAt ?? row.createdAt)}
                      {row.status !== "delivered" && row.status !== "failed"
                        ? ` · ${etaText({ status: row.status, assignedAt: row.assignedAt ?? row.createdAt, etaMinutes: row.etaMinutes })}`
                        : ""}
                    </span>
                  ) : null}
                  <span className="ms-auto text-sm font-medium">
                    {formatMoney(row.totalMinor, 2)}
                  </span>
                </div>

                <div className="mt-1 space-y-0.5 text-sm">
                  <p className="font-medium">{row.customerName ?? tr("Customer")}</p>
                  {row.customerPhone ? (
                    <p className="text-muted-foreground" dir="ltr">
                      {row.customerPhone}
                    </p>
                  ) : null}
                  {row.address ? <p className="text-muted-foreground">{row.address}</p> : null}
                  {row.landmark ? (
                    <p className="text-xs text-muted-foreground">{row.landmark}</p>
                  ) : null}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {riders.length > 0 ? (
                    <form action={assignRiderAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="orderId" value={row.orderId} />
                      <select
                        name="riderId"
                        defaultValue={row.riderId ?? ""}
                        className="min-h-[44px] rounded-md border bg-background px-2 text-sm"
                        aria-label={tr("Rider")}
                      >
                        <option value="">{tr("Rider chunein")}</option>
                        {riders.map((rider) => (
                          <option key={rider.id} value={rider.id}>
                            {rider.name}
                          </option>
                        ))}
                      </select>
                      <input
                        name="etaMinutes"
                        type="number"
                        min={1}
                        max={240}
                        defaultValue={row.etaMinutes ?? 30}
                        className="min-h-[44px] w-20 rounded-md border bg-background px-2 text-sm"
                        aria-label={tr("Minutes")}
                      />
                      <Button type="submit" className="min-h-[44px]">
                        {row.riderId ? tr("Badlein") : tr("Assign")}
                      </Button>
                    </form>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {tr("Koi rider nahi — Staff par role Rider dein")}
                    </p>
                  )}

                  {wa ? (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: "outline", className: "min-h-[44px]" })}
                    >
                      WhatsApp
                    </a>
                  ) : null}

                  {track ? (
                    <a
                      href={track}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: "outline", className: "min-h-[44px]" })}
                    >
                      {tr("Rider link")}
                    </a>
                  ) : null}

                  {row.token && row.status && row.status !== "delivered" && row.status !== "failed" ? (
                    <form action={setRunStatusAction}>
                      <input type="hidden" name="token" value={row.token} />
                      <input type="hidden" name="status" value="delivered" />
                      <Button type="submit" variant="outline" className="min-h-[44px]">
                        {tr("Delivered")}
                      </Button>
                    </form>
                  ) : null}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {load.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{tr("Riders ka kam")}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-muted-foreground">
                  <th className="py-1 text-start font-medium">{tr("Rider")}</th>
                  <th className="py-1 text-end font-medium">{tr("Chal rahe")}</th>
                  <th className="py-1 text-end font-medium">{tr("Mukammal")}</th>
                  <th className="py-1 text-end font-medium">{tr("Nakam")}</th>
                  <th className="py-1 text-end font-medium">{tr("Auzat waqt")}</th>
                </tr>
              </thead>
              <tbody>
                {load.map((row) => (
                  <tr key={row.riderId ?? "none"} className="border-t">
                    <td className="py-1.5">{row.riderName}</td>
                    <td className="py-1.5 text-end">{row.active}</td>
                    <td className="py-1.5 text-end">{row.done}</td>
                    <td className="py-1.5 text-end">{row.failed}</td>
                    <td className="py-1.5 text-end">
                      {row.averageMinutes === null ? "—" : `${row.averageMinutes} min`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

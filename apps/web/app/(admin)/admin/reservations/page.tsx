import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { loadTableBoard } from "@/lib/tables/data";
import {
  countFreeTables,
  loadReservations,
  loadWaitlist,
} from "@/lib/tables/reservations-data";
import {
  canReservationMove,
  isNoShowDue,
  partyText,
  quoteWaitMinutes,
  reservationLabelKey,
  reservationLink,
  summarizeReservations,
  timeText,
  waitlistLabelKey,
  waitlistPosition,
  type ReservationStatus,
} from "@/lib/tables/reservations";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icon } from "@/components/icons";
import {
  addWaitlistAction,
  createReservationAction,
  reservationStatusAction,
  waitlistStatusAction,
} from "./actions";

export const dynamic = "force-dynamic";

const NEXT_STEPS: Record<ReservationStatus, { label: string; status: ReservationStatus }[]> = {
  booked: [
    { label: "Seat", status: "seated" },
    { label: "No show", status: "no_show" },
    { label: "Cancel", status: "cancelled" },
  ],
  seated: [{ label: "Done", status: "completed" }],
  completed: [],
  no_show: [],
  cancelled: [],
};

export default async function ReservationsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; date?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reservations");

  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.date ?? "") ? (params.date as string) : todayISO();

  const [reservations, waitlist, freeTables, board] = await Promise.all([
    loadReservations(scope.tenantId, scope.branchId, date),
    loadWaitlist(scope.tenantId, scope.branchId),
    countFreeTables(scope.tenantId, scope.branchId),
    loadTableBoard(scope.tenantId, scope.branchId),
  ]);

  const summary = summarizeReservations(
    reservations.map((row) => ({ status: row.status, partySize: row.partySize })),
  );

  const quote = quoteWaitMinutes({
    waitingParties: waitlist.length,
    freeTables,
    averageTurnMinutes: 90,
    defaultQuote: 15,
  });

  const tables = board.tables.filter((table) => table.isActive);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="calendar" title={tr("Reservations")} hint={tr("Pehle se aane wale aur khare mehman")} />

      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {params.error === "table_taken" ? tr("Ye table us waqt pehle se book hai") : tr("Kaam nahi hua — dobara koshish karein")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">
          {summary.count} {tr("bookings")}
        </Badge>
        <Badge variant="outline">
          {summary.guests} {tr("guests")}
        </Badge>
        <Badge variant={summary.seated > 0 ? "default" : "outline"}>
          {summary.seated} {tr("seated")}
        </Badge>
        {summary.noShow > 0 ? <Badge variant="destructive">{summary.noShow} {tr("no show")}</Badge> : null}
        <Badge variant="outline">
          {freeTables} {tr("tables free")}
        </Badge>
        <span className="ms-auto text-xs text-muted-foreground">
          {tr("Wait")}: ~{quote} min
        </span>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Reservations")} · {date}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {reservations.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{tr("Is din koi booking nahi")}</p>
          ) : null}

          {reservations.map((row) => {
            const noShow = isNoShowDue(
              { status: row.status, reservedFor: row.reservedFor, durationMinutes: row.durationMinutes },
              15,
            );

            return (
              <div key={row.id} className="rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular-nums font-medium">{timeText(row.reservedFor)}</span>
                  <span className="font-medium">{row.customerName}</span>
                  <span className="text-muted-foreground">{partyText(row.partySize)}</span>
                  {row.tableCode ? <Badge variant="outline">{row.tableCode}</Badge> : null}
                  <Badge variant={row.status === "seated" ? "default" : row.status === "booked" ? "secondary" : "outline"}>
                    {tr(reservationLabelKey(row.status))}
                  </Badge>
                  {noShow ? <Badge variant="destructive">{tr("Late")}</Badge> : null}
                  {row.customerPhone ? (
                    <a
                      className="ms-auto text-xs underline"
                      href={`tel:${row.customerPhone.replace(/[^\d+]/g, "")}`}
                      dir="ltr"
                    >
                      {row.customerPhone}
                    </a>
                  ) : null}
                </div>

                {row.note ? <p className="mt-1 text-xs text-muted-foreground">{row.note}</p> : null}

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {NEXT_STEPS[row.status].map((step) => (
                    <form key={step.status} action={reservationStatusAction}>
                      <input type="hidden" name="id" value={row.id} />
                      <input type="hidden" name="status" value={step.status} />
                      {step.status === "seated" && !row.tableId ? (
                        <div className="flex items-center gap-1">
                          <select
                            name="tableId"
                            className="min-h-[44px] rounded-md border bg-background px-2 text-sm"
                            aria-label={tr("Table")}
                          >
                            {tables.map((table) => (
                              <option key={table.id} value={table.id}>
                                {table.code}
                              </option>
                            ))}
                          </select>
                          <Button type="submit" className="min-h-[44px]">
                            {tr("Seat")}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="submit"
                          variant={step.status === "no_show" || step.status === "cancelled" ? "outline" : "default"}
                          className="min-h-[44px]"
                          disabled={!canReservationMove(row.status, step.status)}
                        >
                          {tr(step.label)}
                        </Button>
                      )}
                    </form>
                  ))}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icon name="users" className="size-4 text-muted-foreground" />
            {tr("Waiting list")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {waitlist.length === 0 ? (
            <p className="py-3 text-center text-sm text-muted-foreground">{tr("Koi khara nahi")}</p>
          ) : null}

          {waitlist.map((row, index) => (
            <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span className="tabular-nums text-muted-foreground">
                {waitlistPosition(row.status, index) ?? "—"}.
              </span>
              <span className="font-medium">{row.customerName}</span>
              <span className="text-muted-foreground">{partyText(row.partySize)}</span>
              <Badge variant={row.status === "called" ? "default" : "secondary"}>
                {tr(waitlistLabelKey(row.status))}
              </Badge>
              {row.quotedMinutes !== null ? (
                <span className="text-xs text-muted-foreground">~{row.quotedMinutes} min</span>
              ) : null}

              <div className="ms-auto flex items-center gap-1.5">
                {row.status === "waiting" ? (
                  <form action={waitlistStatusAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="status" value="called" />
                    <Button type="submit" variant="outline" className="min-h-[44px]">
                      {tr("Call")}
                    </Button>
                  </form>
                ) : null}
                <form action={waitlistStatusAction}>
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="status" value="seated" />
                  <Button type="submit" className="min-h-[44px]">
                    {tr("Seat")}
                  </Button>
                </form>
                <form action={waitlistStatusAction}>
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="status" value="left" />
                  <Button type="submit" variant="ghost" className="min-h-[44px]">
                    {tr("Left")}
                  </Button>
                </form>
              </div>
            </div>
          ))}

          <form action={addWaitlistAction} className="mt-2 grid gap-2 border-t pt-3 sm:grid-cols-4">
            <div className="flex flex-col gap-1">
              <Label htmlFor="wl-name">{tr("Name")}</Label>
              <Input id="wl-name" name="customerName" required maxLength={60} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="wl-phone">{tr("Phone")}</Label>
              <Input id="wl-phone" name="customerPhone" inputMode="tel" maxLength={20} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="wl-party">{tr("Guests")}</Label>
              <Input id="wl-party" name="partySize" type="number" min={1} max={99} defaultValue={2} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="min-h-[44px] w-full">
                {tr("Add to waitlist")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card id="new-reservation">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("New reservation")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createReservationAction} className="grid gap-2 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-name">{tr("Name")}</Label>
              <Input id="rs-name" name="customerName" required maxLength={60} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-phone">{tr("Phone")}</Label>
              <Input id="rs-phone" name="customerPhone" inputMode="tel" maxLength={20} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-party">{tr("Guests")}</Label>
              <Input id="rs-party" name="partySize" type="number" min={1} max={99} defaultValue={2} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-date">{tr("Date")}</Label>
              <Input id="rs-date" name="date" type="date" defaultValue={date} required />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-time">{tr("Time")}</Label>
              <Input id="rs-time" name="time" type="time" defaultValue="20:00" required />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rs-table">{tr("Table")}</Label>
              <select
                id="rs-table"
                name="tableId"
                className="min-h-[44px] rounded-md border bg-background px-2 text-sm"
              >
                <option value="">{tr("Baad mein")}</option>
                {tables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Label htmlFor="rs-note">{tr("Note")}</Label>
              <Input id="rs-note" name="note" maxLength={200} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="min-h-[44px] w-full">
                {tr("Book")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

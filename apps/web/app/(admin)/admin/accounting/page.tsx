import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange } from "@/lib/reports/format";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loadLedger, loadPeriods } from "@/lib/accounting/data";
import {
  coversDate,
  groupByDay,
  kindLabelKey,
  ledgerTotals,
  periodLabel,
  sortLedger,
} from "@/lib/accounting/ledger";
import { lockPeriodAction, unlockPeriodAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/accounting";

const MESSAGES: Record<string, string> = {
  closed: "Period band ho gaya — us arse ki koi entry ab badal nahi sakti.",
  already_closed: "Ye period pehle se band hai.",
  reopened: "Period khul gaya — ab us arse mein entry ho sakti hai.",
};

const ERRORS: Record<string, string> = {
  dates: "Tareekhein theek likhein.",
  order: "Period ka end shuru se pehle nahi ho sakta.",
  future: "Aane wala period band nahi hota.",
  too_long: "Aik period 400 din se lamba nahi ho sakta.",
  overlap: "Ye tareekhein pehle se band period se milti hain.",
  reason: "Wajah likhein (3 harf se zyada).",
  missing: "Period nahi mila.",
  already_open: "Ye period pehle hi khula hai.",
  locked: "Ye tareekh band period mein hai.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

function monthStart(iso: string): string {
  return `${iso.slice(0, 8)}01`;
}

export default async function AccountingPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const today = todayISO();
  const range = clampRange({ from: params.from ?? monthStart(today), to: params.to ?? today }, today);

  const [periods, rows] = await Promise.all([
    loadPeriods(scope.tenantId),
    loadLedger(scope.tenantId, scope.branchId, range.from, range.to),
  ]);

  const totals = ledgerTotals(rows);
  const days = groupByDay(rows);
  const ordered = sortLedger(rows);
  const lockedToday = periods.some(
    (period) => period.status === "closed" && coversDate(period.periodStart, period.periodEnd, today),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="ban" title={tr("Hisab band")} hint={tr("Mahina band karein aur cash book dekhein")} />
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/admin/accounting/ledger?from=${range.from}&to=${range.to}`}
            className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
          >
            {tr("CSV export")}
          </a>
          <a
            href={`/admin/payables`}
            className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
          >
            {tr("Payables")}
          </a>
        </div>
      </div>

      {params.ok && MESSAGES[params.ok] && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr(MESSAGES[params.ok])}
        </p>
      )}

      {params.error && ERRORS[params.error] && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[params.error])}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Sale")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.salesMinor)}</p>
            <p className="text-xs text-muted-foreground">{tr("orders ke total")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Cash in")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.cashInMinor)}</p>
            <p className="text-xs text-muted-foreground">{tr("adaigi jo aayi")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Cash out")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums text-destructive">
              {formatMoney(totals.cashOutMinor)}
            </p>
            <p className="text-xs text-muted-foreground">{tr("kharcha, refund, supplier")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Net cash")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.netCashMinor)}</p>
            <p className="text-xs text-muted-foreground">
              {lockedToday ? tr("aaj ka din band hai") : tr("aaj ka hisaab khula hai")}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">{tr("Period band karein")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={lockPeriodAction} className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="start">{tr("Shuru")}</Label>
                  <Input id="start" name="start" type="date" defaultValue={monthStart(today)} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="end">{tr("Aakhir")}</Label>
                  <Input
                    id="end"
                    name="end"
                    type="date"
                    defaultValue={monthStart(today.slice(0, 8) + "31") > today ? today : `${today.slice(0, 8)}28`}
                    className="mt-1"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="note">{tr("Note")}</Label>
                <Input id="note" name="note" maxLength={200} className="mt-1" />
              </div>
              <Button type="submit" className="min-h-[44px]">
                {tr("Band karein")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {tr("Band hone ke baad us arse ka order, adaigi, refund aur kharcha nahi badlega.")}
              </p>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">{tr("Band periods")}</CardTitle>
          </CardHeader>
          <CardContent>
            {periods.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Abhi koi period band nahi.")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {periods.map((period) => (
                  <li key={period.id} className="rounded-md border p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="flex items-center gap-2 text-sm font-medium">
                          {periodLabel(period.periodStart, period.periodEnd)}
                          <Badge variant={period.status === "closed" ? "destructive" : "outline"}>
                            {period.status === "closed" ? tr("Band") : tr("Khula")}
                          </Badge>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {period.note ? `${period.note} · ` : ""}
                          {new Date(period.closedAt).toLocaleDateString("en-PK")}
                          {period.reopenReason ? ` · ${tr("wajah")}: ${period.reopenReason}` : ""}
                        </p>
                      </div>

                      {period.status === "closed" && (
                        <details>
                          <summary className="cursor-pointer rounded-md border border-input px-2 py-1 text-xs">
                            {tr("Kholein")}
                          </summary>
                          <form action={unlockPeriodAction} className="mt-2 flex items-end gap-2">
                            <input type="hidden" name="periodId" value={period.id} />
                            <div>
                              <Label htmlFor={`reason-${period.id}`}>{tr("Wajah")}</Label>
                              <Input
                                id={`reason-${period.id}`}
                                name="reason"
                                required
                                maxLength={200}
                                className="mt-1 w-48"
                              />
                            </div>
                            <Button type="submit" variant="outline" className="min-h-[40px]">
                              {tr("Khol dein")}
                            </Button>
                          </form>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
            <span>
              {tr("Cash book")} · {range.from} → {range.to}
            </span>
            <form className="flex items-end gap-2 text-xs font-normal" action={BASE}>
              <div>
                <Label htmlFor="from">{tr("Se")}</Label>
                <Input id="from" name="from" type="date" defaultValue={range.from} className="mt-1 h-9 w-36" />
              </div>
              <div>
                <Label htmlFor="to">{tr("Tak")}</Label>
                <Input id="to" name="to" type="date" defaultValue={range.to} className="mt-1 h-9 w-36" />
              </div>
              <Button type="submit" variant="outline" className="min-h-[36px]">
                {tr("Dekhein")}
              </Button>
            </form>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {ordered.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Is arse mein koi entry nahi.")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2 text-left">{tr("Tareekh")}</th>
                    <th className="py-2 text-left">{tr("Qism")}</th>
                    <th className="py-2 text-left">{tr("Hawala")}</th>
                    <th className="py-2 text-left">{tr("Party")}</th>
                    <th className="py-2 text-right">{tr("In")}</th>
                    <th className="py-2 text-right">{tr("Out")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ordered.map((row, index) => (
                    <tr key={`${row.entryDate}-${row.kind}-${row.reference}-${index}`} className="border-t">
                      <td className="py-1.5 tabular-nums">{row.entryDate}</td>
                      <td className="py-1.5">
                        <span className={row.isCash ? "" : "text-muted-foreground"}>{tr(kindLabelKey(row.kind))}</span>
                      </td>
                      <td className="py-1.5">{row.reference}</td>
                      <td className="py-1.5 text-muted-foreground">{row.party}</td>
                      <td className="py-1.5 text-right tabular-nums">
                        {row.inMinor > 0 ? formatMoney(row.inMinor) : ""}
                      </td>
                      <td className="py-1.5 text-right tabular-nums text-destructive">
                        {row.outMinor > 0 ? formatMoney(row.outMinor) : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {days.length > 0 && (
            <div className="mt-3 rounded-md border p-2">
              <p className="text-xs font-medium text-muted-foreground">{tr("Din ke hisaab se net cash")}</p>
              <ul className="mt-1 flex flex-wrap gap-2 text-xs">
                {days.map((day) => (
                  <li key={day.date} className="rounded border px-2 py-1 tabular-nums">
                    {day.date}: {formatMoney(day.netCashMinor)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

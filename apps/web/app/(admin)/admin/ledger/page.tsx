import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadDaybook, loadTrialBalance } from "@/lib/ledger/data";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { todayISO } from "@/lib/expenses/format";

export const dynamic = "force-dynamic";

const SOURCE_LABELS: Record<string, string> = {
  sale: "Sale",
  payment: "Payment",
  refund: "Refund",
  credit_note: "Credit note",
  expense: "Expense",
  paid_in: "Cash paid in",
  paid_out: "Cash paid out",
  rounding: "Rounding",
  tip: "Tip",
  day_close: "Day close",
  opening: "Opening",
  correction: "Correction",
};

function monthStart(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

/**
 * Phase 54 — daybook: har journal entry, uski lines, aur neeche trial balance.
 * Sirf padhne ki screen: ledger append-only hai, yahan se kuch badla nahi jata.
 */
export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?error=session-required");
  const tr = await getTr();

  const params = await searchParams;
  const today = todayISO();
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : monthStart(today);
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : today;

  const [entries, trial] = await Promise.all([
    loadDaybook({ tenantId: scope.tenantId, from, to, limit: 200 }),
    loadTrialBalance({ tenantId: scope.tenantId, from, to }),
  ]);

  const money = (value: number) => formatMoney(value);

  const totalDebit = trial.reduce((sum, row) => sum + row.debitMinor, 0);
  const totalCredit = trial.reduce((sum, row) => sum + row.creditMinor, 0);
  const balanced = totalDebit === totalCredit;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="scale" title={tr("Daybook")} hint={tr("Har sale, kharcha aur refund — debit aur credit barabar")} />

      <form action="/admin/ledger" method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="from">{tr("Se")}</Label>
          <Input id="from" type="date" name="from" defaultValue={from} className="min-h-[44px]" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="to">{tr("Tak")}</Label>
          <Input id="to" type="date" name="to" defaultValue={to} className="min-h-[44px]" />
        </div>
        <Button type="submit" className="min-h-[44px]">
          {tr("Dekhein")}
        </Button>
      </form>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Entries")}</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold tabular-nums">{entries.length}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Debit total")}</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold tabular-nums">{money(totalDebit)}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Credit total")}</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center gap-2 text-2xl font-semibold tabular-nums">
            {money(totalCredit)}
            <Badge variant={balanced ? "secondary" : "destructive"}>
              {balanced ? tr("Balanced") : tr("Farq hai")}
            </Badge>
          </CardContent>
        </Card>
      </div>

      {entries.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {tr("Is arse mein koi entry nahi. Sale ke baad khud banti hai.")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {entries.map((entry) => (
            <Card key={entry.id}>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="text-sm">
                    {SOURCE_LABELS[entry.source] ?? entry.source}
                    {entry.memo ? ` · ${entry.memo}` : ""}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {entry.entryDate}
                    {entry.sourceId ? ` · ${entry.sourceId.slice(0, 8)}` : ""}
                  </p>
                </div>
                <Badge variant="outline">{entry.lines.length}</Badge>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-1">{tr("Khata")}</th>
                      <th className="py-1 text-right">{tr("Debit")}</th>
                      <th className="py-1 text-right">{tr("Credit")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.lines.map((line, index) => (
                      <tr key={`${entry.id}-${index}`} className="border-t">
                        <td className="py-1">
                          <span className="tabular-nums text-muted-foreground">{line.code}</span>{" "}
                          {line.accountName}
                          {line.memo ? (
                            <span className="block text-xs text-muted-foreground">{line.memo}</span>
                          ) : null}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {line.debitMinor > 0 ? money(line.debitMinor) : "—"}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {line.creditMinor > 0 ? money(line.creditMinor) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{tr("Trial balance")}</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-1">{tr("Code")}</th>
                <th className="py-1">{tr("Khata")}</th>
                <th className="py-1">{tr("Qism")}</th>
                <th className="py-1 text-right">{tr("Debit")}</th>
                <th className="py-1 text-right">{tr("Credit")}</th>
              </tr>
            </thead>
            <tbody>
              {trial.map((row) => (
                <tr key={row.code} className="border-t">
                  <td className="py-1 tabular-nums">{row.code}</td>
                  <td className="py-1">{row.name}</td>
                  <td className="py-1 text-muted-foreground">{row.kind}</td>
                  <td className="py-1 text-right tabular-nums">
                    {row.debitMinor > 0 ? money(row.debitMinor) : "—"}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {row.creditMinor > 0 ? money(row.creditMinor) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

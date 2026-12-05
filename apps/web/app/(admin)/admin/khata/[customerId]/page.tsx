import Link from "next/link";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { khataTone, limitUsedPct, loadKhataState, loadStatement, PAY_METHODS } from "@/lib/crm/khata";
import { priceLabel } from "@/lib/billing/plan";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { chargeAction, payAction, setLimitAction, writeoffAction } from "../actions";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  charge: "Udhaar",
  payment: "Wasooli",
  adjustment: "Adjust",
  writeoff: "Maaf",
};

/** 48.1 — aik customer ka register (statement) + kaam. */
export default async function KhataCustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ customerId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { customerId } = await params;
  const query = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=/admin/khata/${customerId}`);

  const [state, entries] = await Promise.all([
    loadKhataState(scope.tenantId, customerId),
    loadStatement(scope.tenantId, customerId),
  ]);

  const back = `/admin/khata/${customerId}`;
  const tone = khataTone(state.balanceMinor, state.creditLimitMinor);
  const pct = limitUsedPct(state.balanceMinor, state.creditLimitMinor);

  return (
    <div className="space-y-4">
      <PageIntro icon="notebook" title={tr("Register")} hint={tr("Udhaar, wasooli aur maaf — sab tarteeb se")} />

      <Link href="/admin/khata" className="text-sm underline">
        {tr("Wapas khata")}
      </Link>

      {query.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Save ho gaya")}</p>
      ) : null}
      {query.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua")}: {query.error}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>
              {tr("Baqi")}: {priceLabel(state.balanceMinor)}
            </span>
            <Badge variant={tone === "over" ? "destructive" : tone === "near" ? "secondary" : "outline"}>
              {tr("limit")} {priceLabel(state.creditLimitMinor)}
            </Badge>
            {state.isBlocked ? <Badge variant="destructive">{tr("band")}</Badge> : null}
            {state.isAdvance ? <Badge variant="secondary">{tr("advance jama")}</Badge> : null}
            {state.daysOverdue > 0 ? (
              <Badge variant="destructive">
                {state.daysOverdue} {tr("din purana")}
              </Badge>
            ) : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="h-2 w-full rounded-full bg-muted">
            <div
              className={tone === "over" ? "h-2 rounded-full bg-destructive" : "h-2 rounded-full bg-primary"}
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <form action={payAction} className="space-y-2 rounded-md border p-3">
              <input type="hidden" name="customerId" value={customerId} />
              <input type="hidden" name="back" value={back} />
              <p className="text-xs font-medium text-muted-foreground">{tr("Paisa wasool hua")}</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Raqam (Rs)")}</span>
                  <input
                    name="amount"
                    type="number"
                    min={1}
                    step="1"
                    required
                    className="mt-1 block min-h-[36px] w-28 rounded-md border bg-background px-2"
                  />
                </label>
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Tareeqa")}</span>
                  <select name="method" defaultValue="cash" className="mt-1 block min-h-[36px] rounded-md border bg-background px-2">
                    {PAY_METHODS.map((method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("reference")}</span>
                  <input
                    name="reference"
                    maxLength={60}
                    className="mt-1 block min-h-[36px] w-28 rounded-md border bg-background px-2"
                  />
                </label>
                <Button type="submit" className="min-h-[36px]">
                  {tr("Wasooli likhein")}
                </Button>
              </div>
            </form>

            <form action={chargeAction} className="space-y-2 rounded-md border p-3">
              <input type="hidden" name="customerId" value={customerId} />
              <input type="hidden" name="back" value={back} />
              <p className="text-xs font-medium text-muted-foreground">{tr("Naya udhaar (haath se)")}</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Raqam (Rs)")}</span>
                  <input
                    name="amount"
                    type="number"
                    min={1}
                    step="1"
                    required
                    className="mt-1 block min-h-[36px] w-28 rounded-md border bg-background px-2"
                  />
                </label>
                <label className="flex-1 text-xs">
                  <span className="text-muted-foreground">{tr("Tafseel")}</span>
                  <input
                    name="note"
                    maxLength={200}
                    className="mt-1 block min-h-[36px] w-full rounded-md border bg-background px-2"
                  />
                </label>
                <Button type="submit" variant="outline" className="min-h-[36px]">
                  {tr("Udhaar likhein")}
                </Button>
              </div>
            </form>

            <form action={setLimitAction} className="space-y-2 rounded-md border p-3">
              <input type="hidden" name="customerId" value={customerId} />
              <input type="hidden" name="back" value={back} />
              <p className="text-xs font-medium text-muted-foreground">{tr("Limit aur mohlat")}</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Limit (Rs)")}</span>
                  <input
                    name="limit"
                    type="number"
                    min={0}
                    step="100"
                    defaultValue={Math.round(state.creditLimitMinor / 100)}
                    className="mt-1 block min-h-[36px] w-28 rounded-md border bg-background px-2"
                  />
                </label>
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Kitne din")}</span>
                  <input
                    name="dueDays"
                    type="number"
                    min={0}
                    max={180}
                    defaultValue={state.dueDays}
                    className="mt-1 block min-h-[36px] w-20 rounded-md border bg-background px-2"
                  />
                </label>
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" name="blocked" defaultChecked={state.isBlocked} />
                  {tr("Khata band")}
                </label>
                <Button type="submit" variant="outline" className="min-h-[36px]">
                  {tr("Save")}
                </Button>
              </div>
            </form>

            <form action={writeoffAction} className="space-y-2 rounded-md border p-3">
              <input type="hidden" name="customerId" value={customerId} />
              <input type="hidden" name="back" value={back} />
              <p className="text-xs font-medium text-muted-foreground">{tr("Maaf karna")}</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs">
                  <span className="text-muted-foreground">{tr("Raqam (Rs)")}</span>
                  <input
                    name="amount"
                    type="number"
                    min={1}
                    step="1"
                    required
                    className="mt-1 block min-h-[36px] w-24 rounded-md border bg-background px-2"
                  />
                </label>
                <label className="flex-1 text-xs">
                  <span className="text-muted-foreground">{tr("Wajah")}</span>
                  <input
                    name="note"
                    required
                    maxLength={200}
                    className="mt-1 block min-h-[36px] w-full rounded-md border bg-background px-2"
                  />
                </label>
                <Button type="submit" variant="destructive" className="min-h-[36px]">
                  {tr("Maaf karein")}
                </Button>
              </div>
            </form>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Register")} ({entries.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {entries.length === 0 ? <p className="text-muted-foreground">{tr("Abhi koi entry nahi.")}</p> : null}
          {entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center gap-2 border-b pb-1 last:border-0">
              <Badge variant={entry.kind === "charge" ? "secondary" : entry.kind === "payment" ? "default" : "outline"}>
                {tr(KIND_LABEL[entry.kind] ?? entry.kind)}
              </Badge>
              <span className="font-medium">{priceLabel(entry.amountMinor)}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(entry.createdAt).toLocaleString("en-PK")}
              </span>
              {entry.method ? <span className="text-xs text-muted-foreground">{entry.method}</span> : null}
              {entry.reference ? <span className="text-xs text-muted-foreground">{entry.reference}</span> : null}
              {entry.note ? <span className="text-xs text-muted-foreground">· {entry.note}</span> : null}
              <span className="ms-auto text-xs text-muted-foreground">
                {tr("baqi")}: {priceLabel(entry.runningMinor)}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

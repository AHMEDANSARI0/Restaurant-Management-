import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { loadPettyBoxes, loadPettyEntries } from "@/lib/accounting/extra-data";
import { categoryLabelKey, kindLabelKey, PETTY_CATEGORIES, pettyTotals } from "@/lib/accounting/petty-cash";
import { savePettyBoxAction, spendPettyAction, topupPettyAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/petty-cash";

const ERRORS: Record<string, string> = {
  amount: "Raqam zero se zyada likhein.",
  reason: "Wajah likhein (3 harf se zyada).",
  not_enough: "Box mein itna cash nahi.",
  future: "Aane wali tareekh nahi chalti.",
  name: "Box ka naam likhein.",
  float: "Float negative nahi ho sakta.",
  box: "Pehle box banayein.",
  period_locked: "Ye tareekh band period mein hai.",
  not_found: "Box nahi mila.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

const MESSAGES: Record<string, string> = {
  box_saved: "Cash box tayyar hai.",
  spent: "Kharcha darj ho gaya — P&L mein bhi aa gaya.",
  topped_up: "Counter se cash box mein daal diya.",
};

export default async function PettyCashPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; box?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const today = todayISO();
  const boxes = await loadPettyBoxes(scope.tenantId, scope.branchId);
  const active = boxes.find((box) => box.id === params.box) ?? boxes[0] ?? null;
  const entries = active ? await loadPettyEntries(scope.tenantId, active.id) : [];
  const totals = pettyTotals(entries);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="plus-circle" title={tr("Petty cash")} hint={tr("Chhota cash box — chai, rickshaw, sabzi")} />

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

      {!active && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">{tr("Pehla cash box banayein")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={savePettyBoxAction} className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="name">{tr("Naam")}</Label>
                <Input id="name" name="name" required maxLength={60} defaultValue={tr("Counter ka petty cash")} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="float">{tr("Shuru ka cash (float)")}</Label>
                <Input id="float" name="float" type="number" min="0" step="0.01" defaultValue="5000" className="mt-1" />
              </div>
              <div className="flex items-end">
                <Button type="submit" className="min-h-[44px]">
                  {tr("Box banayein")}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {active && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Box mein cash")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(active.balanceMinor, 0)}</p>
                <p className="text-xs text-muted-foreground">
                  {active.name} · {tr("float")} {formatMoney(active.floatMinor, 0)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Yahan se kharcha")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.outMinor, 0)}</p>
                <p className="text-xs text-muted-foreground">{entries.length} {tr("entries")}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Andar aaya")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.inMinor, 0)}</p>
                <p className="text-xs text-muted-foreground">{tr("counter se top-up")}</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">{tr("Kharcha likhein")}</CardTitle>
              </CardHeader>
              <CardContent>
                <form action={spendPettyAction} className="grid gap-2">
                  <input type="hidden" name="boxId" value={active.id} />
                  <input type="hidden" name="balanceMinor" value={active.balanceMinor} />

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="amount">{tr("Raqam")}</Label>
                      <Input id="amount" name="amount" type="number" min="1" step="0.01" required className="mt-1" />
                    </div>
                    <div>
                      <Label htmlFor="category">{tr("Qism")}</Label>
                      <select
                        id="category"
                        name="category"
                        defaultValue="supplies"
                        className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-sm"
                      >
                        {PETTY_CATEGORIES.map((category) => (
                          <option key={category} value={category}>
                            {tr(categoryLabelKey(category))}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="reason">{tr("Wajah")}</Label>
                    <Input id="reason" name="reason" required maxLength={200} placeholder={tr("rickshaw sabzi ke liye")} className="mt-1" />
                  </div>

                  <div>
                    <Label htmlFor="occurredOn">{tr("Tareekh")}</Label>
                    <Input id="occurredOn" name="occurredOn" type="date" defaultValue={today} className="mt-1" />
                  </div>

                  <Button type="submit" className="min-h-[44px]">
                    {tr("Kharcha darj karein")}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    {tr("Kharcha expenses mein bhi jata hai — P&L aur cash book khud sahi rehte hain.")}
                  </p>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">{tr("Counter se cash daalein (top-up)")}</CardTitle>
              </CardHeader>
              <CardContent>
                <form action={topupPettyAction} className="grid gap-2">
                  <input type="hidden" name="boxId" value={active.id} />

                  <div>
                    <Label htmlFor="topupAmount">{tr("Raqam")}</Label>
                    <Input id="topupAmount" name="amount" type="number" min="1" step="0.01" required className="mt-1" />
                  </div>

                  <div>
                    <Label htmlFor="topupReason">{tr("Wajah")}</Label>
                    <Input id="topupReason" name="reason" required maxLength={200} placeholder={tr("counter se cash daala")} className="mt-1" />
                  </div>

                  <Button type="submit" variant="outline" className="min-h-[44px]">
                    {tr("Top-up karein")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">{tr("Cash box ki entries")}</CardTitle>
            </CardHeader>
            <CardContent>
              {entries.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Abhi koi entry nahi.")}</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {entries.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-1.5 text-sm">
                      <span className="flex items-center gap-2">
                        <Badge variant={entry.kind === "in" ? "secondary" : "outline"}>{tr(kindLabelKey(entry.kind))}</Badge>
                        <span className="tabular-nums">{formatMoney(entry.amountMinor, 0)}</span>
                        <span className="text-muted-foreground">{entry.reason}</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {entry.occurredOn}
                        {entry.category ? ` · ${tr(categoryLabelKey(entry.category))}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

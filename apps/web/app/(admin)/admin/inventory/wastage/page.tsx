import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadStock, loadWastage } from "@/lib/inventory/data";
import { WASTAGE_REASONS, summarizeWastage } from "@/lib/inventory/wastage";
import { formatMoney, formatQuantity, unitLabel } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { recordWastageAction } from "../actions";

export const dynamic = "force-dynamic";

/**
 * Phase 60 — wastage log.
 *
 * Pehle wastage inventory page ke aam "movement" form se hota tha — wajah poochi hi
 * nahi jati thi. Yahan wajah lazmi hai, mahine ka total hai, aur har entry ka hisaab
 * (kitna, kitne ka, kis wajah se) mojood hai.
 */

const MESSAGES: Record<string, string> = {
  spoiled: "Wastage recorded — spoiled.",
  expired: "Wastage recorded — expired.",
  dropped: "Wastage recorded — dropped.",
  returned: "Wastage recorded — customer return.",
  test: "Wastage recorded — test or tasting.",
  other: "Wastage recorded.",
};

const ERRORS: Record<string, string> = {
  "no-tenant": "Tenant could not be resolved.",
  invalid: "The form values were not valid.",
  "invalid-quantity": "Enter a positive quantity such as 1.5.",
  "too-large": "That quantity looks too large — please check it.",
  "invalid-reason": "Pick a reason (spoiled / expired / dropped …).",
  "note-required": "A note is required for \"Other reason\".",
  "note-too-long": "The note cannot be longer than 200 characters.",
  "save-failed": "Wastage could not be saved.",
};

function monthRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: from.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
}

export default async function WastagePage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const tr = await getTr();
  const { ok, error } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inventory/wastage");

  const range = monthRange();
  const [stock, entries] = await Promise.all([
    loadStock(scope.branchId),
    loadWastage(scope.branchId, range.from, range.to),
  ]);

  const totals = summarizeWastage(
    entries.map((row) => ({
      ingredientId: row.ingredientId,
      ingredientName: row.ingredientName,
      unit: row.unit,
      quantityMilli: row.wastageMilli,
      valueMinor: row.wastageValueMinor,
      reasonCode: row.reasonCode,
      createdAt: row.day,
    })),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="trash" title={tr("Wastage")} hint={tr("Kya zaya hua, kitne ka, kis wajah se")} />
          <p className="text-sm text-muted-foreground">
            {scope.branchName} · {range.from} → {range.to}
          </p>
        </div>
        <div className="flex gap-2">
          <a
            className="inline-flex min-h-[36px] items-center rounded-md border px-3 text-sm"
            href={`/api/admin/inventory/export?report=wastage&from=${range.from}&to=${range.to}`}
          >
            CSV
          </a>
          <a className="inline-flex min-h-[36px] items-center rounded-md border px-3 text-sm" href="/admin/inventory">
            {tr("Stock")}
          </a>
        </div>
      </div>

      {ok && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(MESSAGES[ok] ?? "Wastage record ho gaya.")}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr(ERRORS[error] ?? "Kuch ghalat hua.")}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Is mahine zaya")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(totals.valueMinor)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Entries")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{totals.entries}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Sab se bari wajah")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold">
              {totals.byReason[0] ? `${tr(totals.byReason[0].label)} · ${formatMoney(totals.byReason[0].valueMinor)}` : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Wastage likhein")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={recordWastageAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label htmlFor="ingredientId">{tr("Ingredient")}</Label>
              <select
                id="ingredientId"
                name="ingredientId"
                required
                className="mt-1 min-h-[40px] w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                {stock.map((row) => (
                  <option key={row.ingredientId} value={row.ingredientId}>
                    {row.name} ({formatQuantity(row.stockMilli, row.unit)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="quantity">{tr("Quantity (kg / L / pcs)")}</Label>
              <Input id="quantity" name="quantity" placeholder="1.5" required inputMode="decimal" className="mt-1" />
            </div>
            <div>
              <Label htmlFor="reasonCode">{tr("Wajah")}</Label>
              <select
                id="reasonCode"
                name="reasonCode"
                required
                className="mt-1 min-h-[40px] w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                {WASTAGE_REASONS.map((reason) => (
                  <option key={reason.code} value={reason.code}>
                    {tr(reason.label)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="note">{tr("Note (optional)")}</Label>
              <Input id="note" name="note" maxLength={200} className="mt-1" placeholder={tr("jaise: fridge band tha")} />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" className="min-h-[44px]">
                {tr("Wastage save karein")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tr("Wajah wise")}</CardTitle>
          </CardHeader>
          <CardContent>
            {totals.byReason.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Is mahine kuch zaya nahi hua.")}</p>
            ) : (
              <ul className="divide-y text-sm">
                {totals.byReason.map((row) => (
                  <li key={row.reasonCode} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {tr(row.label)} <span className="text-muted-foreground">· {row.entries}</span>
                    </span>
                    <span className="tabular-nums">{formatMoney(row.valueMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Ingredient wise")}</CardTitle>
          </CardHeader>
          <CardContent>
            {totals.byIngredient.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Kuch nahi.")}</p>
            ) : (
              <ul className="divide-y text-sm">
                {totals.byIngredient.slice(0, 10).map((row) => (
                  <li key={row.ingredientId} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {row.name}{" "}
                      <span className="text-muted-foreground">· {formatQuantity(row.quantityMilli, row.unit)}</span>
                    </span>
                    <span className="tabular-nums">{formatMoney(row.valueMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Entries")}</CardTitle>
        </CardHeader>
        <CardContent>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Is mahine koi wastage entry nahi.")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2">{tr("Din")}</th>
                    <th className="py-2">{tr("Ingredient")}</th>
                    <th className="py-2">{tr("Wajah")}</th>
                    <th className="py-2 text-right">{tr("Quantity")}</th>
                    <th className="py-2 text-right">{tr("Value")}</th>
                    <th className="py-2 text-right">{tr("Entries")}</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.slice(0, 60).map((row, index) => (
                    <tr key={`${row.ingredientId}-${row.day}-${row.reasonCode}-${index}`} className="border-b last:border-0">
                      <td className="py-2">{row.day}</td>
                      <td className="py-2">{row.ingredientName}</td>
                      <td className="py-2">
                        <Badge variant="outline">
                          {tr(WASTAGE_REASONS.find((reason) => reason.code === row.reasonCode)?.label ?? "Doosri wajah")}
                        </Badge>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {formatQuantity(row.wastageMilli, row.unit)} {unitLabel(row.unit)}
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(row.wastageValueMinor)}</td>
                      <td className="py-2 text-right tabular-nums">{row.entries}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

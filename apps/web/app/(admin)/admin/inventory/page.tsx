import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import {
  loadAuto86,
  loadLowStock,
  loadRecentMovements,
  loadStock,
  loadSuggestions,
  loadSuppliers,
} from "@/lib/inventory/data";
import { summarizeLowStock } from "@/lib/inventory/low-stock";
import {
  MOVEMENT_KINDS,
  formatMoney,
  formatQuantity,
  formatSignedMoney,
  movementKindLabel,
  stockTone,
  stockToneLabel,
  unitLabel,
} from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { finalizeCountAction, recordMovementAction, refreshAuto86Action } from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  purchase: "Stock receive ho gaya.",
  wastage: "Wastage record ho gaya.",
  adjustment: "Adjustment save ho gaya.",
  count: "Stock count finalize ho gaya — farq ledger mein likh diya.",
  auto86: "Auto 86 finished — some items were turned off.",
  "auto86-none": "Auto 86 finished — nothing needed changing.",
};

const ERRORS: Record<string, string> = {
  "no-tenant": "Tenant resolve nahi hua.",
  invalid: "Form ki values theek nahi thin.",
  "invalid-quantity": "Quantity positive number mein likhein (jaise 2.5).",
  "invalid-cost": "Cost Rs per kg/L mein likhein (jaise 700).",
  "movement-failed": "Stock movement save nahi hua.",
  "invalid-count": "Count ki koi value theek nahi thi.",
  "empty-count": "Kam az kam ek ingredient ka count likhein.",
  "count-failed": "Stock count save nahi hua.",
};

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const tr = await getTr();
  const { ok, error } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inventory");

  const [stock, suppliers, suggestions, movements, lowStock, auto86] = await Promise.all([
    loadStock(scope.branchId),
    loadSuppliers(scope.tenantId),
    loadSuggestions(scope.branchId),
    loadRecentMovements(scope.branchId, 12),
    loadLowStock(scope.branchId),
    loadAuto86(scope.tenantId, scope.branchId),
  ]);
  const lowSummary = summarizeLowStock(lowStock);

  const totalValue = stock.reduce((sum, row) => sum + row.stockValueMinor, 0);
  const outCount = stock.filter((row) => row.stockMilli <= 0).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="box" title={tr("Stock")} hint={tr("Maal kitna hai, kya kharidna hai")} />
          <p className="text-sm text-muted-foreground">{scope.branchName}</p>
        </div>
        <div className="flex gap-2">
          <a href="/admin/inventory/recipes" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Recipes
          </a>
          <a href="/admin/inventory/wastage" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Wastage
          </a>
          <a href="/admin/inventory/reports" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Reports
          </a>
          <a
            href={`/api/admin/inventory/export?report=stock`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            CSV
          </a>
        </div>
      </div>

      {ok && MESSAGES[ok] && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">{tr(MESSAGES[ok])}</div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr(ERRORS[error] ?? "Kuch ghalat hua.")}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Stock value</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(totalValue)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Kam stock")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{lowSummary.total}</p>
            <p className="text-xs text-muted-foreground">
              {tr("Khatam")}: {lowSummary.out} · {tr("Critical")}: {lowSummary.critical} · {tr("Kam")}: {lowSummary.low}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Khatam")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{outCount}</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tr("Kam stock — kitne din chalega")}</CardTitle>
          </CardHeader>
          <CardContent>
            {lowStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Sab stock reorder level se ooper hai.")}</p>
            ) : (
              <ul className="divide-y text-sm">
                {lowStock.slice(0, 12).map((row) => (
                  <li key={row.ingredientId} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0">
                      <Badge variant={row.severity === "out" ? "destructive" : "outline"}>{tr(
                        row.severity === "out" ? "Khatam" : row.severity === "critical" ? "Critical" : "Kam",
                      )}</Badge>{" "}
                      <span className="truncate">{row.name}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatQuantity(row.stockMilli, row.unit)}
                        {row.daysOfCover === null ? "" : ` · ${row.daysOfCover} ${tr("din")}`}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      +{formatQuantity(row.suggestedQtyMilli, row.unit)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Auto 86 (stock khatam)")}</CardTitle>
          </CardHeader>
          <CardContent>
            {auto86.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tr("Koi item stock khatam hone par band nahi hua.")}
              </p>
            ) : (
              <>
                <ul className="divide-y text-sm">
                  {auto86.slice(0, 8).map((row) => (
                    <li key={row.menuItemId} className="flex items-center justify-between gap-2 py-2">
                      <span className="min-w-0 truncate">
                        {row.name}
                        {row.nameUr ? <span className="text-muted-foreground"> · {row.nameUr}</span> : null}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {row.auto86At ? new Date(row.auto86At).toISOString().slice(0, 16).replace("T", " ") : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  {tr("Stock wapas aane par item khud on ho jata hai.")}
                </p>
              </>
            )}
            <form action={refreshAuto86Action} className="mt-3">
              <Button type="submit" variant="outline" className="min-h-[40px]">
                {tr("Abhi check karein")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Stock movement</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={recordMovementAction} className="grid gap-3">
              <div>
                <Label htmlFor="ingredientId">Ingredient</Label>
                <select
                  id="ingredientId"
                  name="ingredientId"
                  required
                  className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  {stock.map((row) => (
                    <option key={row.ingredientId} value={row.ingredientId}>
                      {row.name} ({formatQuantity(row.stockMilli, row.unit)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="kind">Type</Label>
                  <select
                    id="kind"
                    name="kind"
                    className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    {MOVEMENT_KINDS.map((kind) => (
                      <option key={kind.value} value={kind.value}>
                        {kind.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="quantity">Quantity (kg / L / pcs)</Label>
                  <Input id="quantity" name="quantity" placeholder="2.5" required className="mt-1" />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="unitCost">Cost Rs per kg/L (optional)</Label>
                  <Input id="unitCost" name="unitCost" placeholder="700" className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="supplierId">Supplier (purchase)</Label>
                  <select
                    id="supplierId"
                    name="supplierId"
                    className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">—</option>
                    {suppliers.map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <Label htmlFor="note">Note</Label>
                <Input id="note" name="note" placeholder={tr("invoice #, wajah…")} className="mt-1" />
              </div>

              <Button type="submit">Save movement</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Purchase suggestions</CardTitle>
          </CardHeader>
          <CardContent>
            {suggestions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Sab kuch stock mein hai")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {suggestions.map((row) => (
                  <li key={row.ingredientId} className="flex items-center justify-between border-b pb-1 last:border-0">
                    <span>
                      {row.ingredientName}
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatQuantity(row.stockMilli, row.unit)} / reorder {formatQuantity(row.reorderLevelMilli, row.unit)}
                      </span>
                    </span>
                    <span className="tabular-nums">
                      +{formatQuantity(row.suggestedQtyMilli, row.unit)} · {formatMoney(row.suggestedValueMinor)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Stock</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2">Ingredient</th>
                <th className="py-2 text-right">Stock</th>
                <th className="py-2 text-right">Reorder level</th>
                <th className="py-2 text-right">Cost / kg</th>
                <th className="py-2 text-right">Value</th>
                <th className="py-2 text-right">{tr("Halat")}</th>
              </tr>
            </thead>
            <tbody>
              {stock.map((row) => {
                const tone = stockTone(row.stockMilli, row.reorderLevelMilli);
                return (
                  <tr key={row.ingredientId} className="border-t">
                    <td className="py-2">
                      {row.name}
                      <span className="text-muted-foreground"> ({unitLabel(row.unit)})</span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatQuantity(row.stockMilli, row.unit)}</td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">
                      {formatQuantity(row.reorderLevelMilli, row.unit)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(row.costPer1000Minor)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(row.stockValueMinor)}</td>
                    <td className="py-2 text-right">
                      <Badge variant={tone === "ok" ? "outline" : tone === "low" ? "secondary" : "destructive"}>
                        {stockToneLabel(tone, tr)}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Stock count</CardTitle>
          </CardHeader>
          <CardContent>
            <details>
              <summary className="cursor-pointer text-sm font-medium">{tr("Count shuru karein")}</summary>
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("Jo mojood hai wo likhein — theoretical se farq khud calculate hoga aur ledger mein adjust ho jayega.")}
              </p>
              <form action={finalizeCountAction} className="mt-3 grid gap-2">
                {stock.map((row) => (
                  <div key={row.ingredientId} className="flex items-center gap-2">
                    <span className="flex-1 text-sm">
                      {row.name} <span className="text-muted-foreground">({unitLabel(row.unit)})</span>
                    </span>
                    <Input
                      name={`counted-${row.ingredientId}`}
                      placeholder={String(Math.round((row.stockMilli / 1000) * 1000) / 1000)}
                      className="w-28"
                    />
                  </div>
                ))}
                <Input name="note" placeholder={tr("count ka note (optional)")} />
                <Button type="submit" variant="outline">
                  {tr("Count finalize karein")}
                </Button>
              </form>
            </details>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Aakhri movements</CardTitle>
          </CardHeader>
          <CardContent>
            {movements.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Abhi koi movement nahi.")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {movements.map((row) => (
                  <li key={row.id} className="flex items-center justify-between border-b pb-1 last:border-0">
                    <span>
                      {row.ingredientName}
                      <span className="text-muted-foreground"> · {movementKindLabel(row.kind)}</span>
                      {row.note && <span className="text-muted-foreground"> · {row.note}</span>}
                    </span>
                    <span className="tabular-nums">{formatSignedMoney(row.valueMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

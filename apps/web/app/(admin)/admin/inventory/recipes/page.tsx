import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCosting, loadRecipe, loadStock } from "@/lib/inventory/data";
import { foodCostTone, formatMoney, formatPercentFromBps } from "@/lib/inventory/format";
import { costItems, summarizeCosting, DEFAULT_TARGET_FOOD_COST_BPS } from "@/lib/inventory/costing";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RecipeEditor } from "@/components/inventory/recipe-editor";
import { saveRecipeAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string; ok?: string; error?: string }>;
}) {
  const tr = await getTr();
  const { item, ok, error } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inventory/recipes");

  const [costingRaw, stock] = await Promise.all([loadCosting(scope.tenantId), loadStock(scope.branchId)]);
  // Phase 60 — margin/food-cost ka hisaab pure lib se (UI aur CSV ek hi niyam).
  const costing = costItems(
    costingRaw.map((row) => ({
      menuItemId: row.menuItemId,
      itemName: row.itemName,
      categoryName: row.categoryName,
      priceMinor: row.priceMinor,
      costMinor: row.costMinor,
      hasRecipe: row.hasRecipe,
    })),
  );
  const costingSummary = summarizeCosting(costing);
  const selected = costing.find((row) => row.menuItemId === item) ?? costing.find((row) => row.hasRecipe) ?? costing[0];
  const lines = selected ? await loadRecipe(scope.tenantId, selected.menuItemId) : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageIntro icon="book" title={tr("Recipes")} hint={tr("Ek plate mein kitna maal lagta hai")} />
        <a
          href="/api/admin/inventory/export?report=costing"
          className="inline-flex min-h-[36px] items-center rounded-md border px-3 text-sm"
        >
          CSV
        </a>
      </div>

      {/* Phase 60 — costing ka khulasa: kaun se items mehange pad rahe hain */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Average food cost")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatPercentFromBps(costingSummary.averageFoodCostBps)}</p>
            <p className="text-xs text-muted-foreground">
              {tr("Target")} {formatPercentFromBps(DEFAULT_TARGET_FOOD_COST_BPS)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Mehange items")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{costingSummary.bad}</p>
            <p className="text-xs text-muted-foreground">
              {tr("Food cost 45% se zyada")} · {tr("dekhne wale")}: {costingSummary.watch}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Recipe nahi")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{costingSummary.itemsWithoutRecipe}</p>
            <p className="text-xs text-muted-foreground">{tr("In ka cost maloom nahi — recipe likhein.")}</p>
          </CardContent>
        </Card>
      </div>

      {ok && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr("Recipe save ho gayi.")}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr("Recipe save nahi hui — ingredients aur quantity check karein.")}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader>
            <CardTitle>Menu items</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[70vh] overflow-y-auto">
            <ul className="flex flex-col text-sm">
              {costing.map((row) => {
                const tone = foodCostTone(row.foodCostBps);
                return (
                  <li key={row.menuItemId} className="border-b last:border-0">
                    <a
                      href={`/admin/inventory/recipes?item=${row.menuItemId}`}
                      className={`flex items-center justify-between gap-2 py-2 ${
                        selected?.menuItemId === row.menuItemId ? "font-semibold" : ""
                      }`}
                    >
                      <span>
                        {row.itemName}
                        <span className="block text-xs text-muted-foreground">{row.categoryName}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {!row.hasRecipe ? (
                          <Badge variant="outline">{tr("recipe nahi")}</Badge>
                        ) : (
                          <Badge variant={tone === "good" ? "outline" : tone === "watch" ? "secondary" : "destructive"}>
                            {formatPercentFromBps(row.foodCostBps)}
                          </Badge>
                        )}
                        <span className="tabular-nums text-muted-foreground">
                          {formatMoney(row.priceMinor)}
                          {row.suggestedIncreaseBps > 0 ? (
                            <span className="block text-xs text-destructive">
                              {tr("barhayein")} {formatPercentFromBps(row.suggestedIncreaseBps)}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {selected ? selected.itemName : "Recipe"}
              {selected && (
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  price {formatMoney(selected.priceMinor)} · cost {formatMoney(selected.costMinor)} · margin{" "}
                  {formatMoney(selected.marginMinor)}
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {selected ? (
              <RecipeEditor
                menuItemId={selected.menuItemId}
                action={saveRecipeAction}
                initialLines={lines.map((line) => ({
                  ingredientId: line.ingredientId,
                  quantityMilli: line.quantityMilli,
                }))}
                ingredients={stock.map((row) => ({
                  id: row.ingredientId,
                  name: row.name,
                  unit: row.unit,
                  costPer1000Minor: row.costPer1000Minor,
                }))}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{tr("Koi menu item nahi mila.")}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCosting, loadRecipe, loadStock } from "@/lib/inventory/data";
import { foodCostTone, formatMoney, formatPercentFromBps } from "@/lib/inventory/format";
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

  const [costing, stock] = await Promise.all([loadCosting(scope.tenantId), loadStock(scope.branchId)]);
  const selected = costing.find((row) => row.menuItemId === item) ?? costing.find((row) => row.hasRecipe) ?? costing[0];
  const lines = selected ? await loadRecipe(scope.tenantId, selected.menuItemId) : [];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <PageIntro icon="book" title={tr("Recipes")} hint={tr("Ek plate mein kitna maal lagta hai")} />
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
                        <span className="tabular-nums text-muted-foreground">{formatMoney(row.priceMinor)}</span>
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

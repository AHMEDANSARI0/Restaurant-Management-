"use client";

import { Icon } from "@/components/icons";

import { useTr } from "@/lib/i18n/client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatQuantity, parseQuantityToMilli, unitLabel } from "@/lib/inventory/format";

export type EditorIngredient = {
  id: string;
  name: string;
  unit: string;
  costPer1000Minor: number;
};

type Row = { key: string; ingredientId: string; quantity: string };

let counter = 0;
function nextKey(): string {
  counter += 1;
  return `row-${counter}`;
}

export function RecipeEditor({
  menuItemId,
  ingredients,
  initialLines,
  action,
}: {
  menuItemId: string;
  ingredients: EditorIngredient[];
  initialLines: Array<{ ingredientId: string; quantityMilli: number }>;
  action: (formData: FormData) => void;
}) {
  const tr = useTr();
  const [rows, setRows] = useState<Row[]>(() =>
    initialLines.length > 0
      ? initialLines.map((line) => ({
          key: nextKey(),
          ingredientId: line.ingredientId,
          quantity: String(line.quantityMilli / 1000),
        }))
      : [{ key: nextKey(), ingredientId: ingredients[0]?.id ?? "", quantity: "" }],
  );

  const cost = useMemo(() => {
    return rows.reduce((sum, row) => {
      const ingredient = ingredients.find((item) => item.id === row.ingredientId);
      const milli = parseQuantityToMilli(row.quantity) ?? 0;
      if (!ingredient || milli <= 0) return sum;
      return sum + Math.round((milli * ingredient.costPer1000Minor) / 1_000_000);
    }, 0);
  }, [rows, ingredients]);

  function update(key: string, patch: Partial<Row>) {
    setRows((previous) => previous.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  const payload = JSON.stringify(
    rows
      .filter((row) => row.ingredientId && parseQuantityToMilli(row.quantity))
      .map((row) => ({ ingredientId: row.ingredientId, quantity: row.quantity })),
  );

  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="menuItemId" value={menuItemId} />
      <input type="hidden" name="lines" value={payload} />

      {rows.map((row) => {
        const ingredient = ingredients.find((item) => item.id === row.ingredientId);
        return (
          <div key={row.key} className="flex items-end gap-2">
            <div className="flex-1">
              <Label className="text-xs">Ingredient</Label>
              <select
                value={row.ingredientId}
                onChange={(event) => update(row.key, { ingredientId: event.target.value })}
                className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                {ingredients.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({unitLabel(item.unit)})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-28">
              <Label className="text-xs">Qty ({ingredient ? unitLabel(ingredient.unit) : "g"})</Label>
              <Input
                value={row.quantity}
                onChange={(event) => update(row.key, { quantity: event.target.value })}
                placeholder="150"
                className="mt-1"
                inputMode="decimal"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRows((previous) => previous.filter((item) => item.key !== row.key))}
              aria-label={tr("Line hatao")}
            >
              <Icon name="x" className="size-4" />
            </Button>
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRows((previous) => [...previous, { key: nextKey(), ingredientId: ingredients[0]?.id ?? "", quantity: "" }])}
        >
          + Ingredient
        </Button>
        <p className="text-sm">
          Cost per portion: <span className="font-semibold tabular-nums">{formatMoney(cost)}</span>
          {rows.length > 0 && (
            <span className="text-muted-foreground">
              {" "}
              · {formatQuantity(rows.reduce((sum, row) => sum + (parseQuantityToMilli(row.quantity) ?? 0), 0), "g")} total
            </span>
          )}
        </p>
      </div>

      <Button type="submit">{tr("Recipe save karein")}</Button>
    </form>
  );
}

"use client";

import { useTr } from "@/lib/i18n/client";

import { useState } from "react";
import Link from "next/link";
import { CURRENCIES, formatMoney } from "@restaurant/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MenuAdminData, MenuAdminItem } from "@/lib/menu/data";
import {
  archiveItemAction,
  createCategoryAction,
  createItemAction,
  setAvailabilityAction,
  updateCategoryAction,
  updateItemAction,
} from "@/app/(admin)/admin/menu/actions";

type Props = { data: MenuAdminData };

const currency = CURRENCIES.PKR;

export function MenuManager({ data }: Props) {
  const tr = useTr();
  const [editing, setEditing] = useState<MenuAdminItem | null>(null);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [showItemForm, setShowItemForm] = useState(false);

  const money = (minor: number) =>
    formatMoney(minor, { currency, displayDecimals: currency.displayDecimals });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Categories</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowCategoryForm((value) => !value)}
          >
            {showCategoryForm ? "Close" : "New category"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {showCategoryForm && (
            <form action={createCategoryAction} className="grid gap-2 rounded-md border p-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <Label htmlFor="new-category-name">Name</Label>
                <Input id="new-category-name" name="name" required maxLength={60} />
              </div>
              <div>
                <Label htmlFor="new-category-name-ur">Urdu name</Label>
                <Input id="new-category-name-ur" name="nameUr" maxLength={60} dir="rtl" />
              </div>
              <div>
                <Label htmlFor="new-category-sort">Sort</Label>
                <Input id="new-category-sort" name="sortOrder" type="number" min={0} defaultValue={0} />
              </div>
              <div className="sm:col-span-4">
                <Button type="submit" size="sm">
                  Create category
                </Button>
              </div>
            </form>
          )}

          <ul className="divide-y">
            {data.categories.length === 0 && (
              <li className="py-2 text-sm text-muted-foreground">No categories yet.</li>
            )}
            {data.categories.map((category) => (
              <li key={category.id} className="flex flex-wrap items-center gap-2 py-2">
                <form action={updateCategoryAction} className="flex flex-1 flex-wrap items-end gap-2">
                  <input type="hidden" name="categoryId" value={category.id} />
                  <div className="min-w-[140px] flex-1">
                    <Label htmlFor={`cat-${category.id}`} className="sr-only">
                      Category name
                    </Label>
                    <Input id={`cat-${category.id}`} name="name" defaultValue={category.name} required />
                  </div>
                  <div className="w-24">
                    <Label htmlFor={`cat-sort-${category.id}`} className="sr-only">
                      Sort order
                    </Label>
                    <Input
                      id={`cat-sort-${category.id}`}
                      name="sortOrder"
                      type="number"
                      min={0}
                      defaultValue={category.sortOrder}
                    />
                  </div>
                  <Button type="submit" variant="outline" size="sm">
                    Save
                  </Button>
                </form>
                <Badge variant="outline">{category.itemCount} items</Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Items</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing(null);
              setShowItemForm((value) => !value);
            }}
          >
            {showItemForm ? "Close" : "New item"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {(showItemForm || editing) && (
            <ItemForm
              key={editing?.id ?? "new"}
              item={editing}
              categories={data.categories}
              taxRates={data.taxRates}
              onDone={() => {
                setEditing(null);
                setShowItemForm(false);
              }}
            />
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="py-2">Item</th>
                  <th className="py-2">{tr("Category")}</th>
                  <th className="py-2">Price</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-3 text-muted-foreground">
                      No items yet.
                    </td>
                  </tr>
                )}
                {data.items.map((item) => (
                  <tr key={item.id} className="border-b align-top">
                    <td className="py-2">
                      <Link href={`/admin/menu/${item.id}`} className="font-medium underline-offset-2 hover:underline">
                        {item.name}
                      </Link>
                      {item.sku && <p className="text-xs text-muted-foreground">{item.sku}</p>}
                      {item.isWeighed && <Badge variant="outline">per kg</Badge>}
                    </td>
                    <td className="py-2">{item.categoryName}</td>
                    <td className="py-2">{money(item.priceMinor)}</td>
                    <td className="py-2">
                      {item.isAvailable ? (
                        <Badge variant="secondary">Available</Badge>
                      ) : (
                        <Badge variant="destructive">86 · {item.unavailableReason ?? "out"}</Badge>
                      )}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditing(item);
                            setShowItemForm(false);
                          }}
                        >
                          Edit
                        </Button>

                        <form action={setAvailabilityAction}>
                          <input type="hidden" name="itemId" value={item.id} />
                          <input type="hidden" name="available" value={item.isAvailable ? "false" : "true"} />
                          <Button type="submit" variant={item.isAvailable ? "destructive" : "secondary"} size="sm">
                            {item.isAvailable ? "Mark 86" : "Restore"}
                          </Button>
                        </form>

                        <form action={archiveItemAction}>
                          <input type="hidden" name="itemId" value={item.id} />
                          <Button type="submit" variant="ghost" size="sm">
                            Archive
                          </Button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ItemForm({
  item,
  categories,
  taxRates,
  onDone,
}: {
  item: MenuAdminItem | null;
  categories: MenuAdminData["categories"];
  taxRates: MenuAdminData["taxRates"];
  onDone: () => void;
}) {
  const tr = useTr();
  const action = item ? updateItemAction : createItemAction;
  const priceMajor = item ? (item.priceMinor / 100).toString() : "";

  return (
    <form action={action} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
      {item && <input type="hidden" name="itemId" value={item.id} />}

      <div>
        <Label htmlFor="item-name">Name</Label>
        <Input id="item-name" name="name" defaultValue={item?.name ?? ""} required maxLength={80} />
      </div>
      <div>
        <Label htmlFor="item-name-ur">Urdu name</Label>
        <Input id="item-name-ur" name="nameUr" defaultValue={item?.nameUr ?? ""} dir="rtl" maxLength={80} />
      </div>
      <div>
        <Label htmlFor="item-category">{tr("Category")}</Label>
        <select
          id="item-category"
          name="categoryId"
          required
          defaultValue={item?.categoryId ?? categories[0]?.id ?? ""}
          className="flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="item-tax">Tax rate</Label>
        <select
          id="item-tax"
          name="taxRateId"
          defaultValue={item?.taxRateId ?? ""}
          className="flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          <option value="">No tax</option>
          {taxRates.map((rate) => (
            <option key={rate.id} value={rate.id}>
              {rate.name} ({(rate.rateBps / 100).toFixed(2)}% {rate.isInclusive ? "incl." : "excl."})
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="item-price">Price</Label>
        <Input
          id="item-price"
          name="price"
          inputMode="decimal"
          defaultValue={priceMajor}
          placeholder="450"
          required
        />
      </div>
      <div>
        <Label htmlFor="item-sku">SKU</Label>
        <Input id="item-sku" name="sku" defaultValue={item?.sku ?? ""} maxLength={40} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="item-recipe">{tr("Recipe card note")}</Label>
        <textarea
          id="item-recipe"
          name="recipeNote"
          maxLength={300}
          rows={2}
          defaultValue={item?.recipeNote ?? ""}
          placeholder={tr("Masalan: 2 roti, 1 boti — kitchen ke liye")}
          className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("Khaali chhorein to recipe link nahi banega (86 ke waqt madad karta hai).")}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <input id="item-weighed" name="isWeighed" type="checkbox" defaultChecked={item?.isWeighed} className="h-5 w-5" />
        <Label htmlFor="item-weighed">Sold by weight</Label>
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm">
          {item ? "Save changes" : "Create item"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

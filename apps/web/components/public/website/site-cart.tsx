"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addLine,
  CART_EVENT,
  cartCount,
  cartKey,
  cartSubtotal,
  decodeCart,
  lineKey,
  lineTotalMinor,
  replaceLine,
  setQuantity,
  type CartLine,
  type CartModifier,
} from "@/lib/website/cart";

/** 48.7 — dish ke choices (menu RPC se aate hain). */
export type SiteModifierGroup = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: { id: string; name: string; priceDeltaMinor: number }[];
};

type Labels = {
  add: string;
  added: string;
  cart: string;
  empty: string;
  checkout: string;
  remove: string;
  variant: string[];
  variantNames: string[];
  quantities: string;
  /** 48.7 */
  choose: string;
  chooseTitle: string;
  required: string;
  optional: string;
  upTo: string;
  save: string;
  edit: string;
  cancel: string;
  extra: string;
};

function useCart(slug: string): [CartLine[], (next: CartLine[]) => void] {
  const [lines, setLines] = useState<CartLine[]>([]);

  useEffect(() => {
    const read = (): void => setLines(decodeCart(window.localStorage.getItem(cartKey(slug))));
    read();
    window.addEventListener(CART_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(CART_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, [slug]);

  const write = useCallback(
    (next: CartLine[]) => {
      window.localStorage.setItem(cartKey(slug), JSON.stringify(next));
      setLines(next);
      window.dispatchEvent(new Event(CART_EVENT));
    },
    [slug],
  );

  return [lines, write];
}

function money(minor: number, currency: string): string {
  return `${currency} ${(minor / 100).toLocaleString()}`;
}

/**
 * 48.7 — options chunne ki sheet. "Add" aur "Badlein" dono isi ko use karte hain,
 * is liye aik hi jagah validation (min/max) likhi hai.
 */
export function SiteModifierSheet({
  itemName,
  basePriceMinor,
  currency,
  groups,
  initial,
  labels,
  onClose,
  onConfirm,
}: {
  itemName: string;
  basePriceMinor: number;
  currency: string;
  groups: SiteModifierGroup[];
  initial: string[];
  labels: Labels;
  onClose: () => void;
  onConfirm: (optionIds: string[], modifiers: CartModifier[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(initial);

  const chosenByGroup = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const group of groups) {
      map.set(
        group.id,
        group.options.filter((option) => selected.includes(option.id)).map((option) => option.id),
      );
    }
    return map;
  }, [groups, selected]);

  const missing = groups.filter((group) => (chosenByGroup.get(group.id) ?? []).length < group.minSelect);
  const delta = groups
    .flatMap((group) => group.options)
    .filter((option) => selected.includes(option.id))
    .reduce((sum, option) => sum + option.priceDeltaMinor, 0);

  const toggle = (group: SiteModifierGroup, optionId: string): void => {
    const current = chosenByGroup.get(group.id) ?? [];
    if (current.includes(optionId)) {
      setSelected((previous) => previous.filter((id) => id !== optionId));
      return;
    }
    // max_select 1 ho to radio ki tarah purani choice hatti hai
    const withoutGroup =
      group.maxSelect === 1
        ? selected.filter((id) => !current.includes(id))
        : selected;
    if (current.length >= group.maxSelect) return;
    setSelected([...withoutGroup, optionId]);
  };

  const confirm = (): void => {
    if (missing.length > 0) return;
    const modifiers: CartModifier[] = groups
      .flatMap((group) => group.options)
      .filter((option) => selected.includes(option.id))
      .map((option) => ({ optionId: option.id, name: option.name, priceDeltaMinor: option.priceDeltaMinor }));
    onConfirm(modifiers.map((modifier) => modifier.optionId), modifiers);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={labels.chooseTitle}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
    >
      <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-2xl border bg-card p-4 shadow-xl sm:rounded-lg">
        <p className="text-xs text-muted-foreground">{labels.chooseTitle}</p>
        <h3 className="font-heading text-base font-semibold">{itemName}</h3>

        <div className="mt-3 space-y-3">
          {groups.map((group) => {
            const chosen = chosenByGroup.get(group.id) ?? [];
            return (
              <fieldset key={group.id} className="rounded-md border p-2">
                <legend className="px-1 text-sm font-medium">
                  {group.name}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {group.isRequired
                      ? `· ${labels.required}`
                      : `· ${labels.optional}${group.maxSelect > 1 ? ` · ${labels.upTo} ${group.maxSelect}` : ""}`}
                  </span>
                </legend>
                <ul className="mt-1 space-y-1">
                  {group.options.map((option) => (
                    <li key={option.id}>
                      <label className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2">
                          <input
                            /*
                              Radio sirf jab choice lazmi ho — warna guest apni chuni hui
                              cheez wapas "un-chun" nahi kar sakta (radio dobara dabane se
                              kuch nahi hota). Optional aik-choice group ko toggle rakhein.
                            */
                            type={group.maxSelect === 1 && group.isRequired ? "radio" : "checkbox"}
                            name={`group-${group.id}`}
                            checked={chosen.includes(option.id)}
                            onChange={() => toggle(group, option.id)}
                          />
                          {option.name}
                        </span>
                        {option.priceDeltaMinor > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {labels.extra} {money(option.priceDeltaMinor, currency)}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            );
          })}
        </div>

        <p className="mt-3 text-sm font-semibold tabular-nums">{money(basePriceMinor + delta, currency)}</p>
        {missing.length > 0 ? (
          <p className="mt-1 text-xs text-destructive">
            {missing.map((group) => group.name).join(" · ")} — {labels.required}
          </p>
        ) : null}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={confirm}
            disabled={missing.length > 0}
            className="min-h-[40px] flex-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {labels.save}
          </button>
          <button type="button" onClick={onClose} className="min-h-[40px] rounded-md border px-3 text-sm">
            {labels.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Dish card ka "cart mein daalein" button — options ho to pehle woh chunein. */
export function AddToCartButton({
  slug,
  itemId,
  name,
  currency,
  unitPriceMinor,
  variants,
  modifiers,
  labels,
}: {
  slug: string;
  itemId: string;
  name: string;
  currency: string;
  unitPriceMinor: number;
  variants: { id: string; name: string; priceMinor: number }[];
  modifiers: SiteModifierGroup[];
  labels: Labels;
}) {
  const [picked, setPicked] = useState(0);
  const [flash, setFlash] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const variant = variants[picked];
  const basePrice = variant?.priceMinor ?? unitPriceMinor;

  const push = (chosen: CartModifier[]): void => {
    const current = decodeCart(window.localStorage.getItem(cartKey(slug)));
    const next = addLine(current, {
      itemId,
      variantId: variant?.id ?? null,
      name,
      variantName: variant?.name ?? null,
      unitPriceMinor: basePrice,
      quantity: 1,
      modifiers: chosen,
    });
    window.localStorage.setItem(cartKey(slug), JSON.stringify(next));
    window.dispatchEvent(new Event(CART_EVENT));
    setFlash(true);
    window.setTimeout(() => setFlash(false), 1500);
  };

  const needsChoice = modifiers.length > 0;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {variants.length > 0 ? (
        <select
          aria-label={labels.variant[0] ?? "Variant"}
          value={picked}
          onChange={(event) => setPicked(Number(event.target.value))}
          className="rounded border px-2 py-1 text-xs"
        >
          {variants.map((option, index) => (
            <option key={option.id} value={index}>
              {option.name}
            </option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        onClick={() => (needsChoice ? setSheetOpen(true) : push([]))}
        className="min-h-[36px] rounded-md border border-primary px-3 text-xs font-medium text-primary hover:bg-primary hover:text-primary-foreground"
      >
        {flash ? labels.added : needsChoice ? labels.choose : labels.add}
      </button>

      {sheetOpen ? (
        <SiteModifierSheet
          itemName={name}
          basePriceMinor={basePrice}
          currency={currency}
          groups={modifiers}
          initial={[]}
          labels={labels}
          onClose={() => setSheetOpen(false)}
          onConfirm={(_ids, chosen) => {
            push(chosen);
            setSheetOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Neeche chipka hua cart bar — sirf jab cart mein kuch ho. */
export function SiteCartBar({
  slug,
  basePath,
  currency,
  labels,
  modifierGroups,
}: {
  slug: string;
  basePath: string;
  currency: string;
  labels: Labels;
  /** 48.7 — line ko badalne (options tabdeel) ke liye us dish ke groups. */
  modifierGroups: Record<string, SiteModifierGroup[]>;
}) {
  const [lines, write] = useCart(slug);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const count = cartCount(lines);
  const editingLine = editing ? (lines.find((line) => lineKey(line) === editing) ?? null) : null;

  if (count === 0) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 p-2 shadow-lg backdrop-blur print:hidden">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => setOpen((value) => !value)} className="text-sm font-medium underline">
            {labels.cart} · {count}
          </button>
          <p className="text-sm font-semibold tabular-nums">{money(cartSubtotal(lines), currency)}</p>
          <Link
            href={`${basePath}/order`}
            className="min-h-[40px] rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            {labels.checkout}
          </Link>
        </div>

        {open ? (
          <ul className="mt-2 max-h-64 space-y-2 overflow-auto text-sm">
            {lines.map((line) => {
              const key = lineKey(line);
              return (
                <li key={key} className="rounded border p-2">
                  <div className="flex items-start justify-between gap-2">
                    <span>
                      {line.name}
                      {line.variantName ? ` — ${line.variantName}` : ""}
                      {line.modifiers.length > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          {line.modifiers.map((modifier) => modifier.name).join(" · ")}
                        </span>
                      ) : null}
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      {money(lineTotalMinor(line), currency)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      aria-label={labels.remove}
                      onClick={() => write(setQuantity(lines, key, line.quantity - 1))}
                      className="h-7 w-7 rounded border"
                    >
                      −
                    </button>
                    <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                    <button
                      type="button"
                      aria-label={labels.quantities}
                      onClick={() => write(setQuantity(lines, key, line.quantity + 1))}
                      className="h-7 w-7 rounded border"
                    >
                      +
                    </button>
                    {Object.keys(modifierGroups).length > 0 && modifierGroups[line.itemId]?.length ? (
                      <button
                        type="button"
                        onClick={() => setEditing(key)}
                        className="ms-1 h-7 rounded border px-2 text-xs"
                      >
                        {labels.edit}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {editingLine ? (
        <SiteModifierSheet
          itemName={editingLine.name}
          basePriceMinor={editingLine.unitPriceMinor}
          currency={currency}
          groups={modifierGroups[editingLine.itemId] ?? []}
          initial={editingLine.modifiers.map((modifier) => modifier.optionId)}
          labels={labels}
          onClose={() => setEditing(null)}
          onConfirm={(_ids, chosen) => {
            write(
              replaceLine(lines, lineKey(editingLine), {
                ...editingLine,
                modifiers: chosen,
              }),
            );
            setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}

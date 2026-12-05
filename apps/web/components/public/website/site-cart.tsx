"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  addLine,
  CART_EVENT,
  cartCount,
  cartKey,
  cartSubtotal,
  decodeCart,
  lineKey,
  setQuantity,
  type CartLine,
} from "@/lib/website/cart";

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

/** Dish card ka "cart mein daalein" button (variant ho to pehle woh chunein). */
export function AddToCartButton({
  slug,
  itemId,
  name,
  unitPriceMinor,
  variants,
  labels,
}: {
  slug: string;
  itemId: string;
  name: string;
  unitPriceMinor: number;
  variants: { id: string; name: string; priceMinor: number }[];
  labels: Pick<Labels, "add" | "added" | "variant" | "variantNames">;
}) {
  const [picked, setPicked] = useState(0);
  const [flash, setFlash] = useState(false);
  const variant = variants[picked];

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
        onClick={() => {
          const current = decodeCart(window.localStorage.getItem(cartKey(slug)));
          const next = addLine(current, {
            itemId,
            variantId: variant?.id ?? null,
            name,
            variantName: variant?.name ?? null,
            unitPriceMinor: variant?.priceMinor ?? unitPriceMinor,
            quantity: 1,
          });
          window.localStorage.setItem(cartKey(slug), JSON.stringify(next));
          window.dispatchEvent(new Event(CART_EVENT));
          setFlash(true);
          window.setTimeout(() => setFlash(false), 1500);
        }}
        className="min-h-[36px] rounded-md border border-primary px-3 text-xs font-medium text-primary hover:bg-primary hover:text-primary-foreground"
      >
        {flash ? labels.added : labels.add}
      </button>
    </div>
  );
}

/** Neeche chipka hua cart bar — sirf jab cart mein kuch ho. */
export function SiteCartBar({
  slug,
  basePath,
  currency,
  labels,
}: {
  slug: string;
  basePath: string;
  currency: string;
  labels: Labels;
}) {
  const [lines, write] = useCart(slug);
  const [open, setOpen] = useState(false);
  const count = cartCount(lines);

  if (count === 0) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 p-2 shadow-lg backdrop-blur print:hidden">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => setOpen((value) => !value)} className="text-sm font-medium underline">
            {labels.cart} · {count}
          </button>
          <p className="text-sm font-semibold tabular-nums">
            {currency} {(cartSubtotal(lines) / 100).toLocaleString()}
          </p>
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
                <li key={key} className="flex items-center justify-between gap-2 rounded border p-2">
                  <span>
                    {line.name}
                    {line.variantName ? ` — ${line.variantName}` : ""}
                  </span>
                  <span className="flex items-center gap-1">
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
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

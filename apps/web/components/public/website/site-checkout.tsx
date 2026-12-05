"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  cartKey,
  cartSubtotal,
  decodeCart,
  deliveryFeeFor,
  encodeCart,
  lineKey,
  setQuantity,
  type AreaQuote,
  type CartLine,
} from "@/lib/website/cart";
import { placeSiteOrderAction } from "@/app/(public)/site/[slug]/order/actions";

type Labels = {
  cart: string;
  empty: string;
  back: string;
  name: string;
  phone: string;
  orderType: string;
  delivery: string;
  takeaway: string;
  pickup: string;
  area: string;
  chooseArea: string;
  address: string;
  notes: string;
  subtotal: string;
  deliveryFee: string;
  total: string;
  place: string;
  minimum: string;
  notDelivering: string;
  cashNotice: string;
  remove: string;
  plus: string;
};

export function SiteCheckout({
  slug,
  currency,
  quotes,
  canOrder,
  busy,
  busyNote,
  labels,
}: {
  slug: string;
  currency: string;
  quotes: AreaQuote[];
  canOrder: boolean;
  busy: boolean;
  busyNote: string | null;
  labels: Labels;
}) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [orderType, setOrderType] = useState<"delivery" | "takeaway" | "pickup">(
    quotes.length > 0 ? "delivery" : "takeaway",
  );
  const [area, setArea] = useState(quotes[0]?.area ?? "");

  useEffect(() => {
    setLines(decodeCart(window.localStorage.getItem(cartKey(slug))));
    setLoaded(true);
  }, [slug]);

  function update(next: CartLine[]): void {
    setLines(next);
    window.localStorage.setItem(cartKey(slug), encodeCart(next));
  }

  const subtotal = cartSubtotal(lines);
  const quote = orderType === "delivery" ? (quotes.find((row) => row.area === area) ?? null) : null;
  const fee = deliveryFeeFor(quote, subtotal);
  const total = subtotal + fee;
  const belowMinimum = quote !== null && subtotal < quote.minOrderMinor;
  const money = (minor: number): string => `${currency} ${(minor / 100).toLocaleString()}`;

  if (!loaded) return <p className="text-sm text-muted-foreground">{labels.cart}…</p>;

  if (lines.length === 0) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">{labels.empty}</p>
        <Link href={`/site/${slug}`} className="underline">
          {labels.back}
        </Link>
      </div>
    );
  }

  if (!canOrder) {
    return (
      <div className="space-y-3 text-sm">
        <p className="rounded-md bg-destructive/10 p-3 text-destructive">
          {busy ? (busyNote ?? labels.notDelivering) : labels.notDelivering}
        </p>
        <Link href={`/site/${slug}`} className="underline">
          {labels.back}
        </Link>
      </div>
    );
  }

  return (
    <form action={placeSiteOrderAction} className="space-y-4 text-sm">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="cart" value={encodeCart(lines)} />

      <ul className="space-y-2">
        {lines.map((line) => {
          const key = lineKey(line);
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
              <span>
                {line.name}
                {line.variantName ? ` — ${line.variantName}` : ""}
                <span className="ml-2 text-xs text-muted-foreground">{money(line.unitPriceMinor)}</span>
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={labels.remove}
                  onClick={() => update(setQuantity(lines, key, line.quantity - 1))}
                  className="h-7 w-7 rounded border"
                >
                  −
                </button>
                <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                <button
                  type="button"
                  aria-label={labels.plus}
                  onClick={() => update(setQuantity(lines, key, line.quantity + 1))}
                  className="h-7 w-7 rounded border"
                >
                  +
                </button>
                <span className="w-20 text-right tabular-nums">{money(line.unitPriceMinor * line.quantity)}</span>
              </span>
            </li>
          );
        })}
      </ul>

      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 font-medium">{labels.orderType}</legend>
        {(["delivery", "takeaway", "pickup"] as const).map((type) => (
          <label key={type} className="flex items-center gap-2">
            <input
              type="radio"
              name="orderType"
              value={type}
              checked={orderType === type}
              onChange={() => setOrderType(type)}
            />
            <span>{type === "delivery" ? labels.delivery : type === "takeaway" ? labels.takeaway : labels.pickup}</span>
          </label>
        ))}
      </fieldset>

      {orderType === "delivery" ? (
        <div className="grid gap-2">
          <label>
            <span className="font-medium">{labels.area}</span>
            <select
              name="area"
              value={area}
              onChange={(event) => setArea(event.target.value)}
              className="mt-1 block w-full rounded border px-2 py-2"
            >
              {quotes.length === 0 ? <option value="">{labels.chooseArea}</option> : null}
              {quotes.map((row) => (
                <option key={row.area} value={row.area}>
                  {row.area} · {money(row.feeMinor)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="font-medium">{labels.address}</span>
            <textarea
              name="address"
              required
              minLength={6}
              maxLength={240}
              rows={2}
              className="mt-1 block w-full rounded border px-2 py-2"
            />
          </label>
          {belowMinimum && quote ? (
            <p className="text-destructive">
              {labels.minimum}: {money(quote.minOrderMinor)}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          <span className="font-medium">{labels.name}</span>
          <input name="name" required minLength={2} maxLength={80} className="mt-1 block w-full rounded border px-2 py-2" />
        </label>
        <label>
          <span className="font-medium">{labels.phone}</span>
          <input
            name="phone"
            required
            inputMode="tel"
            minLength={7}
            maxLength={30}
            className="mt-1 block w-full rounded border px-2 py-2"
          />
        </label>
      </div>

      <label className="block">
        <span className="font-medium">{labels.notes}</span>
        <textarea name="notes" rows={2} maxLength={240} className="mt-1 block w-full rounded border px-2 py-2" />
      </label>

      <dl className="space-y-1 rounded-md border p-3 text-sm">
        <div className="flex justify-between">
          <dt>{labels.subtotal}</dt>
          <dd className="tabular-nums">{money(subtotal)}</dd>
        </div>
        {orderType === "delivery" ? (
          <div className="flex justify-between">
            <dt>{labels.deliveryFee}</dt>
            <dd className="tabular-nums">{money(fee)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between font-semibold">
          <dt>{labels.total}</dt>
          <dd className="tabular-nums">{money(total)}</dd>
        </div>
      </dl>

      <p className="text-xs text-muted-foreground">{labels.cashNotice}</p>

      <button
        type="submit"
        disabled={belowMinimum}
        className="min-h-[44px] w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {labels.place}
      </button>

      <Link href={`/site/${slug}`} className="block text-center text-xs underline">
        {labels.back}
      </Link>
    </form>
  );
}

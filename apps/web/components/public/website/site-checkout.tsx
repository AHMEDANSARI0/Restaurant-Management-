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
  lineTotalMinor,
  setQuantity,
  type AreaQuote,
  type CartLine,
} from "@/lib/website/cart";
import { placeSiteOrderAction } from "@/app/(public)/site/[slug]/order/actions";
import type { SiteSlot } from "@/lib/website/cart-server";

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
  when: string;
  asap: string;
  otpTitle: string;
  otpWhy: string;
  otpSend: string;
  otpSending: string;
  otpSent: string;
  otpCode: string;
  otpDegraded: string;
  otpNeeded: string;
  otpFailed: string;
  phoneFirst: string;
};

export function SiteCheckout({
  slug,
  currency,
  quotes,
  slots,
  otpThresholdMinor,
  canOrder,
  busy,
  busyNote,
  labels,
}: {
  slug: string;
  currency: string;
  quotes: AreaQuote[];
  slots: SiteSlot[];
  otpThresholdMinor: number;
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
  const [slot, setSlot] = useState("");
  const [phone, setPhone] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [code, setCode] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpState, setOtpState] = useState<"idle" | "sent" | "required" | "error" | "degraded">("idle");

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
  const otpRequired = otpThresholdMinor > 0 && total >= otpThresholdMinor;
  const otpBlocking = otpRequired && (!challengeId || code.trim().length < 4);
  const money = (minor: number): string => `${currency} ${(minor / 100).toLocaleString()}`;

  async function sendOtp(): Promise<void> {
    setOtpBusy(true);
    setOtpState("idle");
    try {
      const response = await fetch("/api/site/otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, phone, totalMinor: total }),
      });
      const payload = (await response.json()) as {
        required?: boolean;
        challengeId?: string;
        degraded?: boolean;
        error?: string;
      };

      if (!response.ok || payload.error) {
        setOtpState(payload.error === "phone" ? "error" : "error");
        return;
      }

      if (!payload.required) {
        setChallengeId("");
        setOtpState("required");
        return;
      }

      setChallengeId(payload.challengeId ?? "");
      setOtpState(payload.degraded ? "degraded" : "sent");
    } catch {
      setOtpState("error");
    } finally {
      setOtpBusy(false);
    }
  }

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
      <input type="hidden" name="requestedFor" value={slot} />
      <input type="hidden" name="otpChallengeId" value={otpRequired ? challengeId : ""} />
      <input type="hidden" name="otpCode" value={otpRequired ? code : ""} />

      <ul className="space-y-2">
        {lines.map((line) => {
          const key = lineKey(line);
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
              <span>
                {line.name}
                {line.variantName ? ` — ${line.variantName}` : ""}
                <span className="ml-2 text-xs text-muted-foreground">{money(lineTotalMinor(line))}</span>
                {line.modifiers.length > 0 ? (
                  <span className="block text-xs text-muted-foreground">
                    {line.modifiers.map((modifier) => modifier.name).join(" · ")}
                  </span>
                ) : null}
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

      <label className="block">
        <span className="font-medium">{labels.when}</span>
        <select
          value={slot}
          onChange={(event) => setSlot(event.target.value)}
          className="mt-1 block w-full rounded border px-2 py-2"
        >
          <option value="">{labels.asap}</option>
          {slots.map((option) => (
            <option key={option.at} value={option.at}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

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
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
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

      {otpRequired ? (
        <section className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
          <p className="text-sm font-medium">{labels.otpTitle}</p>
          <p className="text-xs">{labels.otpWhy}</p>
          <div className="flex flex-wrap items-end gap-2">
            <button
              type="button"
              onClick={() => void sendOtp()}
              disabled={otpBusy || phone.replace(/\D/g, "").length < 7}
              className="min-h-[36px] rounded-md border border-amber-700 px-3 text-xs font-medium disabled:opacity-50"
            >
              {otpBusy ? labels.otpSending : labels.otpSend}
            </button>
            <label className="text-xs">
              {labels.otpCode}
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                maxLength={6}
                className="mt-1 block w-28 rounded border px-2 py-1 text-base tracking-widest"
              />
            </label>
          </div>
          <p className="text-xs" aria-live="polite">
            {otpState === "sent"
              ? labels.otpSent
              : otpState === "degraded"
                ? labels.otpDegraded
                : otpState === "error"
                  ? labels.otpFailed
                  : otpState === "required"
                    ? labels.otpNeeded
                    : phone.replace(/\D/g, "").length < 7
                      ? labels.phoneFirst
                      : ""}
          </p>
        </section>
      ) : null}

      <p className="text-xs text-muted-foreground">{labels.cashNotice}</p>

      <button
        type="submit"
        disabled={belowMinimum || otpBlocking}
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

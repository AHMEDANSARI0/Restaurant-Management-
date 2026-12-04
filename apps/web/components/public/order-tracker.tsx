"use client";

import { useTr } from "@/lib/i18n/client";
import { Icon, type IconName } from "@/components/icons";

import { useEffect, useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import type { PublicOrderStatus } from "@/lib/public/menu";
import { formatQuantity, stageIndex } from "@/lib/public/cart";

const STEPS: Array<{ key: string; label: string; icon: IconName }> = [
  { key: "sent_to_kitchen", label: "Kitchen ko bhej diya", icon: "receipt" },
  { key: "preparing", label: "Tayyar ho raha hai", icon: "flame" },
  { key: "ready", label: "Tayyar hai", icon: "bell" },
  { key: "completed", label: "Mukammal", icon: "check-circle" },
];



export function OrderTracker({ initial, orderToken }: { initial: PublicOrderStatus; orderToken: string }) {
  const tr = useTr();
  const [status, setStatus] = useState(initial);
  const base = CURRENCIES[(status.currency as CurrencyCode) in CURRENCIES ? (status.currency as CurrencyCode) : "PKR"];
  const currency = { ...base, exponent: status.currencyExponent };
  const money = (minor: number) => formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const response = await fetch(`/api/public/orders/${orderToken}`, { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as PublicOrderStatus;
        if (!cancelled) setStatus(body);
      } catch {
        // network issue — agla poll try karega
      }
    }

    const timer = setInterval(poll, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [orderToken]);

  const current = stageIndex(status.status);

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-2">
        {STEPS.map((step, index) => {
          const done = index <= current;
          return (
            <li
              key={step.key}
              className={`flex items-center gap-3 rounded-lg border p-3 ${
                done ? "border-primary/40 bg-secondary/40" : "opacity-60"
              }`}
            >
              <Icon
                name={step.icon}
                className={`size-5 ${done ? "text-primary" : "text-muted-foreground"}`}
                strokeWidth={done ? 2 : 1.7}
              />
              <span className={done ? "font-medium" : ""}>{tr(step.label)}</span>
              {index === current && <span className="ml-auto text-xs text-muted-foreground">{tr("abhi")}</span>}
            </li>
          );
        })}
      </ol>

      <section className="rounded-lg border p-3">
        <h2 className="text-sm font-medium">{tr("Aap ka order")}</h2>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {status.items.map((item, index) => (
            <li key={`${item.name}-${index}`} className="flex justify-between">
              <span>
                {formatQuantity(item.quantityMilli)} × {item.name}
              </span>
              <span className="tabular-nums">{money(item.totalMinor)}</span>
            </li>
          ))}
          {status.deliveryFeeMinor > 0 ? (
            <li className="flex justify-between">
              <span>{tr("Delivery fee")}</span>
              <span className="tabular-nums">{money(status.deliveryFeeMinor)}</span>
            </li>
          ) : null}
          <li className="flex justify-between border-t pt-1 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{money(status.totalMinor)}</span>
          </li>
        </ul>
        {status.orderType === "delivery" ? (
          <p className="mt-2 text-sm">
            {status.etaMinutes ? tr("Rider ke saath · andaza {minutes} min", { minutes: status.etaMinutes }) : tr("Delivery order")}
          </p>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">
          {tr("Payment counter par · Status khud update hota rehta hai (har 15 second).")}
        </p>
      </section>

      <a href="/" className="min-h-[44px] text-center text-sm underline">
        {tr("Menu par wapas")}
      </a>
    </div>
  );
}

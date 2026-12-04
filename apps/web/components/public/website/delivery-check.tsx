"use client";

import { useState, useTransition } from "react";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";
import { formatMoney } from "@/lib/inventory/format";
import type { DeliveryCheck } from "@/lib/website/marketing";

type Props = {
  slug: string;
  initial: DeliveryCheck;
  check: (slug: string, area: string) => Promise<DeliveryCheck>;
};

/** "Kya hum aapke ilaqay mein deliver karte hain?" — jawab teen mein se aik: haan / nahi / pata nahi. */
export function DeliveryCheckBox({ slug, initial, check }: Props) {
  const tr = useTr();
  const [area, setArea] = useState("");
  const [result, setResult] = useState<DeliveryCheck>(initial);
  const [asked, setAsked] = useState(false);
  const [pending, startTransition] = useTransition();

  function ask() {
    const value = area.trim();
    if (value.length < 2) return;
    startTransition(async () => {
      const next = await check(slug, value);
      setResult(next);
      setAsked(true);
    });
  }

  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="font-heading text-lg font-semibold">{tr("Do we deliver to you?")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {tr("Type your area — we will say honestly yes, no, or that we still have to check.")}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <input
          value={area}
          onChange={(event) => setArea(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              ask();
            }
          }}
          placeholder={tr("Area or phase")}
          maxLength={60}
          className="min-h-[44px] flex-1 rounded-md border bg-background px-3 text-sm"
        />
        <button
          type="button"
          onClick={ask}
          disabled={pending || area.trim().length < 2}
          className="min-h-[44px] rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {pending ? tr("Checking…") : tr("Check")}
        </button>
      </div>

      {asked ? (
        <p
          role="status"
          className={
            result.inZone === true
              ? "mt-3 flex items-start gap-2 rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
              : "mt-3 flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-sm"
          }
        >
          <Icon name={result.inZone === true ? "check" : "info"} className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {result.inZone === true
              ? tr("{zone} — we deliver here in about {eta} minutes.", {
                  zone: result.zoneName ?? "",
                  eta: String(result.etaMinutes ?? 35),
                })
              : result.inZone === false
                ? tr("Not yet — {area} is outside our delivery areas right now.", { area: area.trim() })
                : tr("We have not set delivery areas yet — please call us.")}
          </span>
        </p>
      ) : null}

      {result.inZone === true ? (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">{tr("Delivery fee")}</dt>
            <dd className="font-medium tabular-nums">{formatMoney(result.feeMinor ?? 0, 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{tr("Minimum order")}</dt>
            <dd className="font-medium tabular-nums">{formatMoney(result.minOrderMinor ?? 0, 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{tr("Ready in")}</dt>
            <dd className="font-medium tabular-nums">
              {result.etaMinutes ?? 35} {tr("min")}
            </dd>
          </div>
        </dl>
      ) : null}

      {result.areas.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {result.areas.slice(0, 12).map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setArea(name)}
              className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted"
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import type { DisplayState } from "@/lib/pos/history";

const POLL_MS = 3000;

function qtyLabel(quantityMilli: number): string {
  const whole = Math.floor(quantityMilli / 1000);
  const fraction = quantityMilli % 1000;
  return fraction === 0 ? String(whole) : `${whole}.${Math.round(fraction / 100)}`;
}

/** Guest screen: har 3 second par server se live order, koi cache nahi. */
export function DisplayScreen({ token }: { token: string }) {
  const tr = useTr();
  const [state, setState] = useState<DisplayState | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const response = await fetch(`/api/pos/display/${token}`, { cache: "no-store" });
        if (!response.ok) {
          if (alive) setOffline(true);
          return;
        }
        const body = (await response.json()) as DisplayState;
        if (alive) {
          setState(body);
          setOffline(false);
        }
      } catch {
        if (alive) setOffline(true);
      }
    };

    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [token]);

  if (!state) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-lg text-muted-foreground">{tr("Rabta ho raha hai…")}</p>
      </main>
    );
  }

  const currency = CURRENCIES[state.currency.code as CurrencyCode] ?? CURRENCIES.PKR;
  const money = (value: number) =>
    formatMoney(value, { currency, displayDecimals: state.displayDecimals, showSymbol: true });

  return (
    <main className="flex min-h-screen flex-col bg-white p-6 text-black">
      <header className="mb-4 flex items-center justify-between border-b pb-3">
        <p className="text-2xl font-semibold">{tr("Aap ka order")}</p>
        {state.orderNumber !== null && (
          <p className="text-2xl font-semibold tabular-nums">#{state.orderNumber}</p>
        )}
      </header>

      {state.lines.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-3xl text-neutral-400">{tr("Khush aamdeed")}</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-col gap-2 overflow-y-auto">
          {state.lines.map((line, index) => (
            <li key={`${line.name}-${index}`} className="flex items-baseline justify-between border-b border-neutral-200 pb-2">
              <span className="text-2xl">
                {qtyLabel(line.quantityMilli)} × {line.name}
              </span>
              <span className="text-2xl tabular-nums">{money(line.totalMinor)}</span>
            </li>
          ))}
        </ul>
      )}

      <footer className="mt-4 flex items-center justify-between border-t pt-3">
        <span className="text-2xl">{tr("Total")}</span>
        <span className="text-4xl font-bold tabular-nums">{money(state.totalMinor)}</span>
      </footer>

      {offline && <p className="mt-3 text-center text-sm text-muted-foreground">{tr("Rabta toot gaya — dobara koshish…")}</p>}
    </main>
  );
}

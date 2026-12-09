"use client";

import { useCallback, useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { formatMoney } from "@restaurant/money";
import { Button } from "@/components/ui/button";

/**
 * Phase 58 — POS par deals (combo / happy hour).
 *
 * Discount ka number server deta hai: `/api/pos/deals` cart ki lines bhejta hai
 * aur wapis `discountMinor`. Screen sirf dikhati hai — order POST par wahi hisaab
 * dobara hota hai, is liye devtools se bachat barhana kaam nahi karta.
 */

export type DealOption = {
  id: string;
  name: string;
  kind: "combo" | "happy_hour";
  discountMinor: number;
};

export function DealSheet({
  lines,
  currencyCode,
  currencySymbol,
  currencyExponent,
  displayDecimals,
  onApply,
  onClose,
}: {
  lines: Array<{ itemId: string; qty: number; unitPriceMinor: number }>;
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
  onApply: (deal: { dealId: string; label: string; discountMinor: number }) => void;
  onClose: () => void;
}) {
  const tr = useTr();
  const [deals, setDeals] = useState<DealOption[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const money = (minor: number) =>
    formatMoney(minor, {
      currency: { code: currencyCode as "PKR", exponent: currencyExponent, symbol: currencySymbol, displayDecimals },
      displayDecimals,
      locale: "en-PK",
    });

  const load = useCallback(async () => {
    setError(null);
    try {
      const listResponse = await fetch("/api/pos/deals", { cache: "no-store" });
      if (listResponse.status === 402) {
        setError(tr("Deals are not in this plan."));
        setDeals([]);
        return;
      }
      if (!listResponse.ok) {
        setError(tr("Deals could not be loaded."));
        setDeals([]);
        return;
      }

      const body = (await listResponse.json()) as { deals: Array<{ id: string; name: string; kind: DealOption["kind"] }> };

      // Har deal ka asli bachat server se (cart ke saath).
      const priced = await Promise.all(
        body.deals.map(async (deal) => {
          const preview = await fetch("/api/pos/deals", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ lines, dealId: deal.id }),
          });
          const result = (await preview.json().catch(() => ({}))) as {
            result?: { discountMinor?: number };
          };
          return {
            id: deal.id,
            name: deal.name,
            kind: deal.kind,
            discountMinor: Number(result.result?.discountMinor ?? 0),
          } satisfies DealOption;
        }),
      );

      setDeals(priced.filter((deal) => deal.discountMinor > 0));
    } catch {
      setError(tr("Network problem — deals nahi mile."));
      setDeals([]);
    }
  }, [lines, tr]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-xl border bg-background p-4 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-lg font-semibold">{tr("Deals")}</h2>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {tr("Close")}
          </Button>
        </div>

        {deals === null && <p className="mt-3 text-sm text-muted-foreground">{tr("Checking deals…")}</p>}
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        {deals?.length === 0 && !error && (
          <p className="mt-3 text-sm text-muted-foreground">
            {tr("Is cart par koi deal nahi banti (ya happy hour ka waqt nahi).")}
          </p>
        )}

        <ul className="mt-3 space-y-2">
          {deals?.map((deal) => (
            <li key={deal.id}>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => {
                  setBusyId(deal.id);
                  onApply({ dealId: deal.id, label: deal.name, discountMinor: deal.discountMinor });
                  onClose();
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg border p-3 text-left text-sm min-h-[44px]"
              >
                <span>
                  {deal.name}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {deal.kind === "combo" ? tr("Combo") : tr("Happy hour")}
                  </span>
                </span>
                <span className="font-medium">− {money(deal.discountMinor)}</span>
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-3 text-xs text-muted-foreground">
          {tr("Ek waqt mein sirf ek deal lagti hai — sab se zyada bachat wali.")}
        </p>
      </div>
    </div>
  );
}

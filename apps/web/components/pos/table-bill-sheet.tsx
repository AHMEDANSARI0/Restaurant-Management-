"use client";

import { useCallback, useEffect, useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { PaymentSheet, type PaymentMethod } from "@/components/pos/payment-sheet";

/**
 * Phase 24 — ek table ka poora bill.
 *
 * Dine-in table par kai order ho sakte hain (naye rounds, ya merge ke baad).
 * Yahan sab ek jagah: order, total, baqi — aur har order par "Pay" (split ke saath).
 */

type BillOrder = {
  id: string;
  orderNumber: number;
  status: string;
  orderType: string;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  addonRound: number;
  addonOf: string | null;
  settled: boolean;
  createdAt: string;
};

type BillResponse = {
  table: { id: string; code: string; label: string; seats: number };
  orders: BillOrder[];
  totals: { totalMinor: number; paidMinor: number; dueMinor: number };
  rounds: { count: number; lastRound: number; addonReady: boolean; addonParentId: string | null };
};

type Props = {
  tableId: string;
  tableLabel: string;
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
  methods: PaymentMethod[];
  onAddon: (parentOrderId: string, round: number) => void;
  onClose: () => void;
};

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  sent_to_kitchen: "In kitchen",
  ready: "Ready",
  served: "Served",
};

export function TableBillSheet({
  tableId,
  tableLabel,
  currencyCode,
  currencySymbol,
  currencyExponent,
  displayDecimals,
  methods,
  onAddon,
  onClose,
}: Props) {
  const tr = useTr();
  const base = CURRENCIES[(currencyCode as CurrencyCode) in CURRENCIES ? (currencyCode as CurrencyCode) : "PKR"];
  const currency = { ...base, exponent: currencyExponent, symbol: currencySymbol };
  const money = (minor: number) => formatMoney(minor, { currency, displayDecimals, locale: "en-PK" });

  const [bill, setBill] = useState<BillResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState<BillOrder | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/pos/tables/${tableId}/orders`, { cache: "no-store" });
      if (!response.ok) {
        setError(tr("Could not load this table's bill."));
        setLoading(false);
        return;
      }
      setBill((await response.json()) as BillResponse);
    } catch {
      setError(tr("Network problem — the bill is not available."));
    } finally {
      setLoading(false);
    }
  }, [tableId, tr]);

  useEffect(() => {
    void load();
  }, [load]);

  const dueMinor = bill?.totals.dueMinor ?? 0;
  const paidMinor = bill?.totals.paidMinor ?? 0;
  const totalMinor = bill?.totals.totalMinor ?? 0;
  const addonReady = bill?.rounds.addonReady ?? false;
  const addonParentId = bill?.rounds.addonParentId ?? null;
  const nextRound = (bill?.rounds.lastRound ?? 0) + 1;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${tableLabel} bill`}
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      >
        <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-lg bg-card p-4 sm:rounded-lg">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-heading text-base font-semibold">
              <Icon name="table" className="size-4 text-muted-foreground" />
              {tableLabel}
            </h2>
            <button type="button" onClick={onClose} className="min-h-[44px] px-2 text-sm underline">
              {tr("Close")}
            </button>
          </div>

          {loading && <p className="mt-3 text-sm text-muted-foreground">{tr("Loading…")}</p>}

          {error && (
            <p role="alert" className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {error}
            </p>
          )}

          {bill && (
            <>
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt>{tr("Bill")}</dt>
                  <dd className="tabular-nums">{money(totalMinor)}</dd>
                </div>
                {paidMinor > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <dt>{tr("Paid")}</dt>
                    <dd className="tabular-nums">{money(paidMinor)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t pt-1 font-heading text-lg font-semibold">
                  <dt>{tr("Due")}</dt>
                  <dd className="tabular-nums">{money(dueMinor)}</dd>
                </div>
              </dl>

              <ul className="mt-3 flex flex-col gap-2">
                {bill.orders.length === 0 && (
                  <li className="text-sm text-muted-foreground">{tr("No open order on this table.")}</li>
                )}

                {bill.orders.map((order) => (
                  <li key={order.id} className="rounded-md border p-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="flex items-center gap-2 text-sm font-medium">
                          #{order.orderNumber}
                          <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                            {order.addonRound > 1 ? `${tr("Add-on")} R${order.addonRound}` : `R${order.addonRound}`}
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {tr(STATUS_LABELS[order.status] ?? order.status)} ·{" "}
                          {new Date(order.createdAt).toLocaleTimeString("en-PK", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <div className="text-end text-sm">
                        <p className="tabular-nums">{money(order.totalMinor)}</p>
                        {order.dueMinor > 0 ? (
                          <p className="tabular-nums text-xs text-destructive">
                            {tr("Due")} {money(order.dueMinor)}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">{tr("Paid")}</p>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2">
                      {order.dueMinor > 0 ? (
                        <Button
                          type="button"
                          className="min-h-[40px] flex-1 text-xs"
                          onClick={() => setPaying(order)}
                        >
                          {tr("Take payment")}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">{tr("Fully paid")}</span>
                      )}
                      <a
                        href={`/print/receipt/${order.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-h-[40px] items-center gap-1 rounded-md border px-2 text-xs"
                      >
                        <Icon name="receipt" className="size-3.5" />
                        {tr("Receipt")}
                      </a>
                    </div>
                  </li>
                ))}
              </ul>

              {dueMinor === 0 && bill.orders.length > 0 && (
                <p role="status" className="mt-3 rounded-md bg-secondary p-2 text-sm">
                  {tr("Table is fully paid.")}
                </p>
              )}

              {addonReady && addonParentId && (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 min-h-[44px] w-full"
                  onClick={() => onAddon(addonParentId, nextRound)}
                >
                  {tr("Add-on order")} · {tr("Round")} {nextRound}
                </Button>
              )}

              <div className="mt-3 flex gap-2">
                <Button type="button" variant="outline" className="min-h-[44px] flex-1" onClick={() => void load()}>
                  {tr("Refresh")}
                </Button>
                <Button type="button" className="min-h-[44px] flex-1" onClick={onClose}>
                  {tr("Done")}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {paying && (
        <PaymentSheet
          orderId={paying.id}
          orderNumber={paying.orderNumber}
          totalMinor={paying.totalMinor}
          paidMinor={paying.paidMinor}
          methods={methods}
          currencyCode={currencyCode}
          currencySymbol={currencySymbol}
          currencyExponent={currencyExponent}
          displayDecimals={displayDecimals}
          onClose={() => setPaying(null)}
          onSettled={() => {
            setPaying(null);
            void load();
          }}
        />
      )}
    </>
  );
}

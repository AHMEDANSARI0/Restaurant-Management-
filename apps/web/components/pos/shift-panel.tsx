"use client";

import { useTr } from "@/lib/i18n/client";

import { useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { shiftVariance, varianceLabel } from "@/lib/payments/tender";

type Breakdown = { method_code: string; method_name: string; amount_minor: number; count: number };

export type Shift = {
  id: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  openingFloatMinor: number;
  expectedMinor: number;
  countedMinor: number | null;
  varianceMinor: number | null;
  collectedMinor: number;
  cashCollectedMinor: number;
  refundMinor: number;
  orderCount: number;
  payments: Breakdown[];
  refunds: Breakdown[];
};

type Props = {
  initialShift: Shift | null;
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
};

export function ShiftPanel({ initialShift, currencyCode, currencySymbol, currencyExponent, displayDecimals }: Props) {
  const tr = useTr();
  const base = CURRENCIES[(currencyCode as CurrencyCode) in CURRENCIES ? (currencyCode as CurrencyCode) : "PKR"];
  const currency = { ...base, exponent: currencyExponent, symbol: currencySymbol };
  const money = (minor: number) => formatMoney(minor, { currency, displayDecimals, locale: "en-PK" });

  const [shift, setShift] = useState<Shift | null>(initialShift);
  const [summary, setSummary] = useState<Shift | null>(
    initialShift && initialShift.status !== "open" ? initialShift : null,
  );
  const [floatText, setFloatText] = useState("0");
  const [countedText, setCountedText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toMinor = (raw: string): number | null => {
    const cleaned = raw.replace(/[,\s]/g, "");
    if (cleaned === "") return 0;
    if (!/^\d+(\.\d{0,4})?$/.test(cleaned)) return null;
    const [whole = "0", fraction = ""] = cleaned.split(".");
    const padded = (fraction + "0".repeat(currencyExponent)).slice(0, currencyExponent);
    return Number(whole) * 10 ** currencyExponent + Number(padded || "0");
  };

  async function refresh(shiftId: string) {
    const response = await fetch("/api/pos/shifts?summary=1");
    if (!response.ok) return;
    const body = (await response.json()) as { summary?: Shift };
    if (body.summary?.id === shiftId) setSummary(body.summary);
  }

  async function open() {
    const value = toMinor(floatText);
    if (value === null) {
      setError(tr("Opening float sahi amount nahi hai."));
      return;
    }

    setBusy(true);
    setError(null);

    const response = await fetch("/api/pos/shifts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "open", openingFloatMinor: value }),
    });

    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(
        body.error === "shift_already_open"
          ? "Is device par shift pehle se open hai."
          : "Shift open nahi ho saki.",
      );
      return;
    }

    const data = (await response.json()) as { shiftId: string };
    const fresh: Shift = {
      id: data.shiftId,
      status: "open",
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingFloatMinor: value,
      expectedMinor: value,
      countedMinor: null,
      varianceMinor: null,
      collectedMinor: 0,
      cashCollectedMinor: 0,
      refundMinor: 0,
      orderCount: 0,
      payments: [],
      refunds: [],
    };
    setShift(fresh);
    setSummary(null);
  }

  async function close() {
    if (!shift) return;
    const value = toMinor(countedText);
    if (value === null) {
      setError(tr("Counted cash sahi amount nahi hai."));
      return;
    }

    setBusy(true);
    setError(null);

    const response = await fetch("/api/pos/shifts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "close", shiftId: shift.id, countedMinor: value }),
    });

    setBusy(false);

    if (!response.ok) {
      setError(tr("Shift close nahi ho saki."));
      return;
    }

    const data = (await response.json()) as { expectedMinor: number; varianceMinor: number };
    setSummary({
      ...shift,
      status: "closed",
      closedAt: new Date().toISOString(),
      countedMinor: value,
      expectedMinor: data.expectedMinor,
      varianceMinor: data.varianceMinor,
    });
    setShift(null);
    setCountedText("");
    await refresh(shift.id);
  }

  function Breakdown({ rows, title, total }: { rows: Breakdown[]; title: string; total: number }) {
    return (
      <div>
        <h3 className="mb-1 text-sm font-medium">{title}</h3>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr("Kuch nahi.")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {rows.map((row) => (
              <li key={row.method_code} className="flex justify-between border-b py-1 last:border-0">
                <span>
                  {row.method_name} <span className="text-muted-foreground">×{row.count}</span>
                </span>
                <span className="tabular-nums">{money(row.amount_minor)}</span>
              </li>
            ))}
            <li className="flex justify-between pt-1 font-medium">
              <span>Total</span>
              <span className="tabular-nums">{money(total)}</span>
            </li>
          </ul>
        )}
      </div>
    );
  }

  if (summary) {
    return (
      <section className="space-y-3 rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-base font-semibold">Shift summary (Z-report)</h2>
          <span className="text-xs text-muted-foreground">
            {summary.status === "closed" ? "closed" : "open"}
          </span>
        </div>

        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{tr("Orders")}</dt>
            <dd className="tabular-nums">{summary.orderCount}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Opening float</dt>
            <dd className="tabular-nums">{money(summary.openingFloatMinor)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Cash collected</dt>
            <dd className="tabular-nums">{money(summary.cashCollectedMinor)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">All payments</dt>
            <dd className="tabular-nums">{money(summary.collectedMinor)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{tr("Refunds")}</dt>
            <dd className="tabular-nums">{money(summary.refundMinor)}</dd>
          </div>
          <div className="flex justify-between border-t pt-1">
            <dt>Expected in drawer</dt>
            <dd className="tabular-nums">{money(summary.expectedMinor)}</dd>
          </div>
          {summary.countedMinor !== null && (
            <>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Counted</dt>
                <dd className="tabular-nums">{money(summary.countedMinor)}</dd>
              </div>
              <div className="flex justify-between font-medium">
                <dt>Variance</dt>
                <dd>{varianceLabel(summary.varianceMinor ?? 0, 10 ** currencyExponent)}</dd>
              </div>
            </>
          )}
        </dl>

        <Breakdown rows={summary.payments} title="Collected by method" total={summary.collectedMinor} />
        <Breakdown rows={summary.refunds} title="Refunds by method" total={summary.refundMinor} />

        <Button type="button" className="min-h-[44px] w-full" onClick={() => setSummary(null)}>
          Back
        </Button>
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="font-heading text-base font-semibold">{shift ? "Open shift" : "Start a shift"}</h2>

      {shift ? (
        <>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Opened</dt>
              <dd>{new Date(shift.openedAt).toLocaleString("en-PK")}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Opening float</dt>
              <dd className="tabular-nums">{money(shift.openingFloatMinor)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Cash expected in drawer</dt>
              <dd className="tabular-nums">{money(shift.expectedMinor)}</dd>
            </div>
          </dl>

          <div className="space-y-2">
            <Label htmlFor="counted">Counted cash</Label>
            <Input
              id="counted"
              inputMode="decimal"
              value={countedText}
              onChange={(event) => setCountedText(event.target.value)}
              placeholder={tr("Drawer mein jitna cash hai")}
            />
            {countedText && toMinor(countedText) !== null && (
              <p className="text-sm text-muted-foreground">
                Variance:{" "}
                <span className="font-medium">
                  {varianceLabel(shiftVariance(shift.expectedMinor, toMinor(countedText) ?? 0), 10 ** currencyExponent)}
                </span>
              </p>
            )}
          </div>

          <Button type="button" className="min-h-[48px] w-full" onClick={() => void close()} disabled={busy}>
            {busy ? "Closing…" : "Close shift & show Z-report"}
          </Button>
        </>
      ) : (
        <>
          <div className="space-y-2">
            <Label htmlFor="float">{tr("Opening float (galle mein cash)")}</Label>
            <Input id="float" inputMode="decimal" value={floatText} onChange={(event) => setFloatText(event.target.value)} />
          </div>
          <Button type="button" className="min-h-[48px] w-full" onClick={() => void open()} disabled={busy}>
            {busy ? "Opening…" : "Open shift"}
          </Button>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        Cash payments khud shift se attach hote hain. Z-report mein cash, card aur wallet sab dikhte hain —
        drawer ka expected sirf cash se banta hai.
      </p>
    </section>
  );
}

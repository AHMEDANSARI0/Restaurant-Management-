"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTr } from "@/lib/i18n/client";
import { formatMoney } from "@/lib/inventory/format";
import type { LiveBoard } from "@/lib/reports/data";

/**
 * Phase 55 — live board (counter ki screen).
 *
 * Har 15 second par khud refresh hota hai. Ye sirf padhta hai: koi number yahan
 * nahi banta, sab `/api/reports/live` se aata hai (jo SQL functions par chalta hai).
 */

const REFRESH_MS = 15_000;

type Props = {
  initial: LiveBoard;
  branchName: string;
};

export function LiveBoardView({ initial, branchName }: Props) {
  const tr = useTr();
  const [board, setBoard] = useState<LiveBoard>(initial);
  const [updatedAt, setUpdatedAt] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/reports/live?from=${initial.from}&to=${initial.to}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as LiveBoard;
      if (!mounted.current) return;
      setBoard(data);
      setError(false);
      setUpdatedAt(new Date().toLocaleTimeString());
    } catch {
      if (mounted.current) setError(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [initial.from, initial.to]);

  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, [refresh]);

  const tiles: { label: string; value: string; note?: string }[] = [
    { label: tr("Net sales"), value: formatMoney(board.netMinor) },
    { label: tr("Orders"), value: String(board.orders) },
    { label: tr("Average ticket"), value: formatMoney(board.avgTicketMinor) },
    { label: tr("Open orders"), value: String(board.openOrders) },
    { label: tr("Tables busy"), value: String(board.occupiedTables) },
    { label: tr("Voids"), value: String(board.voidsCount) },
    { label: tr("Discounts"), value: formatMoney(board.discountMinor) },
    { label: tr("Tips"), value: formatMoney(board.tipMinor) },
    { label: tr("Tax"), value: formatMoney(board.taxMinor) },
    { label: tr("Refunds"), value: formatMoney(board.refundMinor) },
    { label: tr("Expenses"), value: formatMoney(board.expensesMinor) },
    { label: tr("Gross"), value: formatMoney(board.grossMinor) },
  ];

  const maxHour = board.hourly.reduce((max, row) => Math.max(max, row.netMinor), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">{branchName}</Badge>
          <span>
            {board.from} → {board.to}
          </span>
          {updatedAt ? <span>· {tr("Updated")} {updatedAt}</span> : null}
          {error ? <span className="text-destructive">· {tr("Refresh failed")}</span> : null}
        </div>
        <Button variant="outline" className="min-h-[44px]" onClick={refresh} disabled={busy}>
          {busy ? tr("Refreshing…") : tr("Refresh now")}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{tile.label}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{tile.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Payment mix")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {board.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("No payments yet")}</p>
            ) : (
              board.payments.map((row) => (
                <div key={row.methodCode} className="flex items-center justify-between text-sm">
                  <span className="capitalize">{row.methodCode}</span>
                  <span className="tabular-nums">
                    {formatMoney(row.amountMinor)} <span className="text-muted-foreground">× {row.count}</span>
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Top items")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {board.topItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Nothing sold yet")}</p>
            ) : (
              board.topItems.map((row) => (
                <div key={row.name} className="flex items-center justify-between text-sm">
                  <span className="truncate">{row.name}</span>
                  <span className="tabular-nums">{formatMoney(row.grossMinor)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("By hour")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            {board.hourly.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Nothing sold yet")}</p>
            ) : (
              board.hourly.map((row) => (
                <div key={row.hour} className="flex items-center gap-2 text-xs">
                  <span className="w-8 tabular-nums text-muted-foreground">{String(row.hour).padStart(2, "0")}</span>
                  <span className="h-2 flex-1 rounded-sm bg-muted">
                    <span
                      className="block h-2 rounded-sm bg-foreground/70"
                      style={{ width: maxHour > 0 ? `${Math.round((row.netMinor / maxHour) * 100)}%` : "0%" }}
                    />
                  </span>
                  <span className="w-20 text-right tabular-nums">{formatMoney(row.netMinor)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

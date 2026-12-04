"use client";

import { useCallback, useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cartItemCount,
  cartSubtotal,
  groupByGuest,
  sendPreview,
  type SharedLine,
} from "@/lib/tables/group-cart";

const inr = (minor: number) => `Rs ${(minor / 100).toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;

export function GroupCartPanel({
  publicToken,
  tableToken,
  itemNames,
}: {
  publicToken: string;
  tableToken: string;
  itemNames: string[];
}) {
  const tr = useTr();
  const [lines, setLines] = useState<SharedLine[]>([]);
  const [label, setLabel] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/public/cart", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { lines: SharedLine[]; label: string };
      setLines(body.lines);
      setLabel(body.label);
    } catch {
      setError(tr("No internet — try again"));
    }
  }, [tr]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 8000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const add = async (itemId: string) => {
    setError(null);
    const response = await fetch("/api/public/cart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "add", itemId }),
    });
    if (!response.ok) setError(tr("Add nahi hua — dobara koshish karein"));
    await refresh();
  };

  const remove = async (lineId: string) => {
    await fetch("/api/public/cart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "remove", lineId }),
    });
    await refresh();
  };

  const send = async () => {
    setError(null);
    if (name.trim().length < 2) return setError(tr("Enter your name"));
    if (phone.trim().length < 7) return setError(tr("Enter a valid phone number"));

    setBusy(true);
    try {
      const response = await fetch("/api/public/cart/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          publicToken,
          tableToken,
          customerName: name.trim(),
          customerPhone: phone.trim(),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { orderNumber?: number; error?: string };
      if (!response.ok) {
        setError(body.error === "cart_empty" ? tr("Cart is empty") : tr("Order could not be sent — try again"));
        return;
      }
      setPlaced(Number(body.orderNumber ?? 0));
      setLines([]);
    } finally {
      setBusy(false);
    }
  };

  const groups = groupByGuest(lines);
  const preview = sendPreview(lines);

  if (placed) {
    return (
      <section className="rounded-lg border p-3 text-sm">
        <p className="font-medium">{tr("Order")} #{placed}</p>
        <p className="text-muted-foreground">{tr("Kitchen mein chala gaya")}</p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border p-3">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {tr("Shared cart")} {label ? `· ${label}` : ""}
        </h2>
        <span className="text-xs text-muted-foreground">
          {preview.guests} {tr("guests")} · {cartItemCount(lines)} {tr("items")} · {inr(cartSubtotal(lines))}
        </span>
      </header>

      {groups.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{tr("Cart khaali hai.")}</p>
      ) : (
        <div className="mt-2 space-y-2">
          {groups.map((guest) => (
            <div key={guest.label} className="rounded-md border p-2">
              <p className="text-xs font-medium">
                {guest.label} · {inr(guest.subtotalMinor)}
              </p>
              <ul className="mt-1 space-y-1">
                {guest.lines.map((line) => (
                  <li key={line.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      {Math.round(line.quantityMilli / 1000)}× {line.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => void remove(line.id)}
                      className="min-h-[36px] rounded-md border px-2 text-xs"
                    >
                      {tr("Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {itemNames.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {itemNames.slice(0, 8).map((entry) => {
            const [id, itemName] = entry.split("::");
            return (
              <button
                key={id}
                type="button"
                onClick={() => void add(id)}
                className="min-h-[40px] rounded-full border px-3 text-xs"
              >
                + {itemName}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="gc-name">{tr("Name")}</Label>
          <Input id="gc-name" value={name} onChange={(event) => setName(event.target.value)} className="min-h-[44px]" />
        </div>
        <div>
          <Label htmlFor="gc-phone">{tr("Phone")}</Label>
          <Input
            id="gc-phone"
            value={phone}
            inputMode="tel"
            onChange={(event) => setPhone(event.target.value)}
            className="min-h-[44px]"
          />
        </div>
      </div>

      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}

      <Button
        type="button"
        onClick={() => void send()}
        disabled={busy || lines.length === 0}
        className="mt-2 min-h-[48px] w-full"
      >
        {busy ? tr("Please wait…") : tr("Send to kitchen")}
      </Button>
    </section>
  );
}

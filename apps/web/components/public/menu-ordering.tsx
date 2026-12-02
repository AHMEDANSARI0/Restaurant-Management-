"use client";

import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";

import { useMemo, useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicBranch } from "@/lib/public/menu";
import {
  addItem as addLine,
  cartItemCount,
  cartSubtotalMinor,
  removeItem as removeLine,
  type CartLine as Line,
} from "@/lib/public/cart";

export function MenuOrdering({
  branch,
  publicToken,
  table = null,
}: {
  branch: PublicBranch;
  publicToken: string;
  /** Phase 22: table ke QR se aaye to table pehle se maloom hai. */
  table?: { token: string; label: string } | null;
}) {
  const tr = useTr();
  const base = CURRENCIES[(branch.currency as CurrencyCode) in CURRENCIES ? (branch.currency as CurrencyCode) : "PKR"];
  const currency = { ...base, exponent: branch.currencyExponent };
  const money = (minor: number) => formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  const [cart, setCart] = useState<Line[]>([]);
  const [activeCategory, setActiveCategory] = useState(branch.categories[0]?.id ?? "");
  const [checkout, setCheckout] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [tableText, setTableText] = useState("");
  const [orderType, setOrderType] = useState<"dine_in" | "takeaway">("dine_in");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [placed, setPlaced] = useState<{ orderNumber: number; statusUrl: string } | null>(null);

  const subtotal = useMemo(() => cartSubtotalMinor(cart), [cart]);
  const itemCount = cartItemCount(cart);

  function add(itemId: string) {
    const item = branch.categories.flatMap((category) => category.items).find((row) => row.id === itemId);
    if (!item) return;

    setCart((previous) => addLine(previous, { id: item.id, name: item.name, priceMinor: item.priceMinor }));
  }

  function remove(itemId: string) {
    setCart((previous) => removeLine(previous, itemId));
  }

  async function placeOrder() {
    setError(null);

    if (name.trim().length < 2) return setError(tr("Apna naam likhein."));
    if (phone.trim().length < 7) return setError(tr("Sahi phone number likhein (staff isi par call karega)."));
    if (cart.length === 0) return setError(tr("Cart khaali hai."));

    setBusy(true);

    try {
      const response = await fetch("/api/public/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          publicToken,
          clientOrderId: crypto.randomUUID(),
          orderType,
          tableLabel: table ? undefined : tableText.trim() || undefined,
          ...(table ? { tableToken: table.token } : {}),
          customerName: name.trim(),
          customerPhone: phone.trim(),
          notes: notes.trim() || undefined,
          lines: cart.map((line) => ({ itemId: line.itemId, quantityMilli: line.quantityMilli })),
        }),
      });

      const body = (await response.json().catch(() => ({}))) as {
        orderNumber?: number;
        statusUrl?: string;
        error?: string;
      };

      if (!response.ok) {
        setError(
          body.error === "rate_limited"
            ? "Bohat zyada orders — thodi der baad try karein."
            : body.error === "ordering_disabled"
              ? "Is waqt online ordering band hai — counter par order karein."
              : body.error === "day_closed"
                ? "Aaj ka business day band ho chuka hai."
                : "Order nahi ho saka. Dobara try karein.",
        );
        setBusy(false);
        return;
      }

      setPlaced({ orderNumber: Number(body.orderNumber), statusUrl: body.statusUrl ?? "" });
      setCart([]);
    } catch {
      setError(tr("Internet ka masla lagta hai — dobara try karein."));
    } finally {
      setBusy(false);
    }
  }

  if (placed) {
    return (
      <div className="rounded-lg border p-4">
        <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
          <Icon name="check-circle" className="size-5 text-emerald-600" />
          {tr("Order #{number} mil gaya", { number: placed.orderNumber })}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr("Khana tayyar hone par staff aap ko bata dega. Neeche se status dekhte rahein.")}
        </p>
        <a
          href={placed.statusUrl}
          className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-md bg-primary px-3 text-sm text-primary-foreground"
        >
          {tr("Order status dekhein")}
        </a>
        <button
          type="button"
          onClick={() => setPlaced(null)}
          className="mt-2 min-h-[44px] w-full text-sm underline"
        >
          {tr("Naya order")}
        </button>
      </div>
    );
  }

  const categories = branch.categories;
  const items = categories.find((category) => category.id === activeCategory)?.items ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            onClick={() => setActiveCategory(category.id)}
            aria-pressed={category.id === activeCategory}
            className={`min-h-[44px] whitespace-nowrap rounded-full border px-4 text-sm ${
              category.id === activeCategory ? "bg-primary text-primary-foreground" : "bg-card"
            }`}
          >
            {category.name}
          </button>
        ))}
      </div>

      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const inCart = cart.find((line) => line.itemId === item.id);
          return (
            <li key={item.id} className="rounded-lg border p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{item.name}</p>
                  {item.nameUr && <p className="text-sm text-muted-foreground" dir="rtl">{item.nameUr}</p>}
                  <p className="text-sm text-muted-foreground">{money(item.priceMinor)}</p>
                </div>
                <div className="flex items-center gap-2">
                  {inCart && (
                    <>
                      <button
                        type="button"
                        onClick={() => remove(item.id)}
                        className="h-10 w-10 rounded-md border text-lg"
                        aria-label={`${item.name} kam karein`}
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-sm tabular-nums">{inCart.quantityMilli / 1000}</span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => add(item.id)}
                    className="h-10 min-w-[40px] rounded-md border px-3 text-sm"
                    aria-label={`${item.name} add karein`}
                  >
                    {inCart ? "+" : "Add"}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {cart.length > 0 && !checkout && (
        <div className="sticky bottom-3 rounded-lg border bg-card p-3 shadow">
          <div className="flex items-center justify-between text-sm">
            <span>
              {itemCount} item{itemCount === 1 ? "" : "s"}
            </span>
            <span className="font-heading text-lg font-semibold tabular-nums">{money(subtotal)}</span>
          </div>
          <Button type="button" className="mt-2 min-h-[48px] w-full" onClick={() => setCheckout(true)}>
            {tr("Order karein")}
          </Button>
        </div>
      )}

      {checkout && (
        <div className="rounded-lg border p-3">
          <h2 className="font-heading text-base font-semibold">{tr("Order ki tafseel")}</h2>

          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["dine_in", "takeaway"] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setOrderType(type)}
                aria-pressed={orderType === type}
                className={`min-h-[44px] rounded-md border px-2 text-sm ${
                  orderType === type ? "bg-primary text-primary-foreground" : "bg-card"
                }`}
              >
                {type === "dine_in" ? "Table par" : "Parcel / Takeaway"}
              </button>
            ))}
          </div>

          <div className="mt-2 flex flex-col gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="qr-name">Naam</Label>
              <Input id="qr-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="qr-phone">Phone</Label>
              <Input
                id="qr-phone"
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={20}
              />
            </div>
            {table ? (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-2 text-sm">
                <Icon name="table" className="size-4 text-muted-foreground" />
                <span className="font-medium">{table.label}</span>
                <span className="ms-auto text-xs text-muted-foreground">{tr("QR se")}</span>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <Label htmlFor="qr-table">{tr("Table number (optional)")}</Label>
                <Input
                  id="qr-table"
                  value={tableText}
                  onChange={(event) => setTableText(event.target.value)}
                  maxLength={40}
                />
              </div>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="qr-notes">{tr("Koi hidayat? (optional)")}</Label>
              <Input
                id="qr-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={200}
                placeholder={tr("Kam mirch, extra raita…")}
              />
            </div>
          </div>

          <ul className="mt-3 flex flex-col gap-1 border-t pt-2 text-sm">
            {cart.map((line) => (
              <li key={line.itemId} className="flex justify-between">
                <span>
                  {line.quantityMilli / 1000} × {line.name}
                </span>
                <span className="tabular-nums">{money(Math.round((line.priceMinor * line.quantityMilli) / 1000))}</span>
              </li>
            ))}
            <li className="flex justify-between border-t pt-1 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{money(subtotal)}</span>
            </li>
          </ul>

          {error && (
            <p role="alert" className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="button" className="mt-3 min-h-[52px] w-full" onClick={() => void placeOrder()} disabled={busy}>
            {busy ? tr("Order bheja ja raha hai…") : tr("Order confirm karein · {amount}", { amount: money(subtotal) })}
          </Button>
          <button type="button" className="mt-1 min-h-[44px] w-full text-sm underline" onClick={() => setCheckout(false)}>
            {tr("Wapas menu par")}
          </button>
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("Payment counter par — abhi kuch nahi kata jayega.")}
          </p>
        </div>
      )}

      {error && !checkout && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

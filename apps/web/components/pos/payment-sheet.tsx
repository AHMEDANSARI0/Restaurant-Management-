"use client";

import { useTr } from "@/lib/i18n/client";

import { useCallback, useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  TENDER_ERRORS,
  cashQuickAmounts,
  validateTender,
  type PaymentMethodCode,
} from "@/lib/payments/tender";
import {
  SPLIT_CHOICES,
  nextShareDue,
  sharePosition,
  sharesPaid,
} from "@/lib/payments/split";
import { guestShareOf, guestsWithDue, type GuestLine } from "@/lib/payments/guest-split";
import { enqueueOfflinePayment } from "@/lib/offline/enqueue";
import { deviceId } from "@/components/pos/use-draft-sync";
import {
  buildAllocations,
  changeSelection,
  payableItems,
  SHARE_PARTS,
  selectAll,
  selectShare,
  selectionAmount,
  shareProgress,
  selectionSummary,
  selectionTotal,
  toggleItem,
  type PayableItem,
} from "@/lib/payments/item-split";

export type PaymentMethod = {
  code: PaymentMethodCode;
  name: string;
  requiresProof: boolean;
};

type Props = {
  orderId: string;
  orderNumber: number;
  totalMinor: number;
  paidMinor: number;
  methods: PaymentMethod[];
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
  onClose: () => void;
  onSettled: (changeMinor: number) => void;
};

function toMinor(raw: string, exponent: number): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{0,4})?$/.test(cleaned)) return null;
  const [whole = "0", fraction = ""] = cleaned.split(".");
  const padded = (fraction + "0".repeat(exponent)).slice(0, exponent);
  return Number(whole) * 10 ** exponent + Number(padded || "0");
}

export function PaymentSheet({
  orderId,
  orderNumber,
  totalMinor,
  paidMinor,
  methods,
  currencyCode,
  currencySymbol,
  currencyExponent,
  displayDecimals,
  onClose,
  onSettled,
}: Props) {
  const tr = useTr();
  /** Phase 24 — payment ke baad paid amount sheet ke andar hi update hoti hai. */
  const [paidState, setPaidState] = useState(paidMinor);
  const dueMinor = Math.max(0, totalMinor - paidState);
  const base = CURRENCIES[(currencyCode as CurrencyCode) in CURRENCIES ? (currencyCode as CurrencyCode) : "PKR"];
  const currency = { ...base, exponent: currencyExponent, symbol: currencySymbol };

  const money = (minor: number) => formatMoney(minor, { currency, displayDecimals, locale: "en-PK" });

  const [method, setMethod] = useState<PaymentMethodCode>(methods[0]?.code ?? "cash");
  const [amountText, setAmountText] = useState((dueMinor / 10 ** currencyExponent).toString());
  const [tenderedText, setTenderedText] = useState("");
  const [reference, setReference] = useState("");
  /** Phase 58 — gift card: code scanner ya haath se (server par redeem hota hai). */
  const [giftCode, setGiftCode] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastChange, setLastChange] = useState<number | null>(null);
  /** Phase 24 — bill kis hisson mein baantna hai (null = poora bill). */
  const [parts, setParts] = useState<number | null>(null);
  /** Phase 29 — item-wise: kaunsi lines kis ne li. */
  const [itemMode, setItemMode] = useState(false);
  const [items, setItems] = useState<PayableItem[] | null>(null);
  const [selection, setSelection] = useState<Record<string, number>>({});
  const [itemsError, setItemsError] = useState<string | null>(null);

  const paidShares = parts ? sharesPaid(totalMinor, paidState, parts) : 0;
  const nextShare = parts ? nextShareDue(totalMinor, paidState, parts) : dueMinor;

  const amountMinor = toMinor(amountText, currencyExponent) ?? 0;
  const tenderedMinor = tenderedText ? (toMinor(tenderedText, currencyExponent) ?? 0) : amountMinor;
  const changePreview = method === "cash" ? Math.max(0, tenderedMinor - amountMinor) : 0;
  const selected = methods.find((row) => row.code === method);

  const openItems = items ? payableItems(items) : [];
  const guestShares = items
    ? guestShareOf(
        items.map<GuestLine>((item) => ({
          orderItemId: item.id,
          guestLabel: item.guestLabel ?? null,
          name: item.name,
          totalMinor: item.totalMinor,
          paidMinor: item.paidMinor,
        })),
      )
    : [];
  const guestDue = guestsWithDue(guestShares);
  const chosen = selectionSummary(openItems, selection);
  const chosenTotal = selectionTotal(openItems, selection);

  const loadItems = useCallback(async () => {
    setItemsError(null);
    try {
      const response = await fetch(`/api/pos/orders/${orderId}/items`, { cache: "no-store" });
      if (!response.ok) {
        setItemsError(tr("Could not load this order's items."));
        return;
      }
      const data = (await response.json()) as { items: PayableItem[] };
      setItems(data.items);
    } catch {
      setItemsError(tr("Network problem — items are not available."));
    }
  }, [orderId, tr]);

  /** Phase 36 — ESC/POS: local agent ke zariye printer par. */
  const [printing, setPrinting] = useState(false);
  const directPrint = useCallback(async () => {
    setPrinting(true);
    try {
      const response = await fetch("/api/print/escpos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "receipt", orderId, openDrawer: true }),
      });
      if (!response.ok) {
        setError(tr("Printer did not answer — is the print agent running?"));
        return;
      }
      setError(null);
    } catch {
      setError(tr("Printer did not answer — is the print agent running?"));
    } finally {
      setPrinting(false);
    }
  }, [orderId, tr]);

  const toggleItemMode = useCallback(() => {
    setItemMode((previous) => {
      const next = !previous;
      if (next) {
        void loadItems();
      } else {
        setSelection({});
        setAmountText((dueMinor / 10 ** currencyExponent).toString());
      }
      return next;
    });
  }, [currencyExponent, dueMinor, loadItems]);

  const applySelection = useCallback(
    (next: Record<string, number>) => {
      setSelection(next);
      const total = selectionTotal(openItems, next);
      setAmountText((total / 10 ** currencyExponent).toString());
      setTenderedText("");
    },
    [currencyExponent, openItems],
  );

  const submit = useCallback(async () => {
    setError(null);

    const decision = validateTender({
      method,
      amountMinor,
      tenderedMinor: method === "cash" ? tenderedMinor : undefined,
      dueMinor,
    });

    if (!decision.ok) {
      setError(TENDER_ERRORS[decision.error]);
      return;
    }

    // Phase 58 — gift card: balance server par kat-ta hai, offline queue mein nahi
    // (balance check ke baghair card khali ho sakta hai).
    if (method === "gift_card") {
      if (giftCode.trim().length < 8) {
        setError(tr("Gift card code scan karein ya likhein."));
        return;
      }

      setBusy(true);
      try {
        const response = await fetch("/api/pos/giftcards", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            code: giftCode.trim(),
            orderId,
            amountMinor: decision.amountMinor,
            clientPaymentId: crypto.randomUUID(),
          }),
        });

        const body = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          amountMinor?: number;
          balanceAfterMinor?: number;
          message?: string;
        };

        if (!response.ok || body.ok === false) {
          setError(body.message ?? tr("The gift card could not be used."));
          return;
        }

        const paidNow = Number(body.amountMinor ?? 0);
        setPaidState((previous) => {
          const next = previous + paidNow;
          if (next >= totalMinor) onSettled(0);
          return next;
        });
        setAmountText((Math.max(dueMinor - paidNow, 0) / 10 ** currencyExponent).toString());
        setGiftCode("");
      } catch {
        setError(tr("Network problem — gift card check nahi hua."));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (selected?.requiresProof && !proofFile && !reference) {
      setError("Upload a transfer proof or enter a reference number.");
      return;
    }

    setBusy(true);

    // Phase 56 — network girne par yei payload queue mein jata hai
    let proofPath: string | undefined;
    const paymentPayload = {
      orderId,
      clientPaymentId: crypto.randomUUID(),
      methodCode: method,
      amountMinor: decision.amountMinor,
      tenderedMinor: decision.tenderedMinor ?? undefined,
      reference: reference || undefined,
      allocations: itemMode
        ? buildAllocations(openItems, selection).map((row) => ({
            orderItemId: row.orderItemId,
            quantityMilli: row.quantityMilli,
            amountMinor: row.amountMinor,
          }))
        : undefined,
    };

    try {
      if (proofFile) {
        const form = new FormData();
        form.set("file", proofFile);
        form.set("orderId", orderId);
        const upload = await fetch("/api/pos/payments/proof", { method: "POST", body: form });
        if (!upload.ok) {
          setError("Proof upload failed. Try a smaller file.");
          setBusy(false);
          return;
        }
        proofPath = ((await upload.json()) as { path: string }).path;
      }

      const response = await fetch("/api/pos/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...paymentPayload, clientPaymentId: crypto.randomUUID(), proofPath }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
        setError(body.message ?? "Payment could not be saved.");
        setBusy(false);
        return;
      }

      const result = (await response.json()) as { dueMinor: number; changeMinor: number };
      setLastChange(result.changeMinor);
      setPaidState(totalMinor - result.dueMinor);

      if (itemMode) {
        setSelection({});
        await loadItems();
      }

      if (result.dueMinor === 0) {
        onSettled(result.changeMinor);
      } else {
        // split chal raha ho to agla hissa, warna poora baqi
        const nextDue = parts
          ? nextShareDue(totalMinor, totalMinor - result.dueMinor, parts)
          : result.dueMinor;
        setAmountText((Math.max(nextDue, 1) / 10 ** currencyExponent).toString());
        setTenderedText("");
      }
    } catch {
      // Phase 56 — offline: payment zaya nahi hoti, queue mein jati hai
      try {
        await enqueueOfflinePayment({
          deviceId: deviceId(),
          orderId,
          payload: { ...paymentPayload, proofPath },
        });
        setError(tr("Offline — payment is saved on this till and will sync"));
      } catch {
        setError("Network error — the payment was not saved.");
      }
    } finally {
      setBusy(false);
    }
  }, [
    amountMinor,
    currencyExponent,
    dueMinor,
    itemMode,
    openItems,
    selection,
    loadItems,
    parts,
    paidState,
    totalMinor,
    method,
    onSettled,
    orderId,
    proofFile,
    reference,
    selected?.requiresProof,
    tenderedMinor,
    tr,
  ]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Take payment for order ${orderNumber}`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-lg bg-card p-4 sm:rounded-lg">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-base font-semibold">Order #{orderNumber}</h2>
          <button type="button" onClick={onClose} className="min-h-[44px] px-3 text-sm underline">
            Close
          </button>
        </div>

        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Order total</dt>
            <dd>{money(totalMinor)}</dd>
          </div>
          {paidState > 0 && (
            <div className="flex justify-between text-muted-foreground">
              <dt>Already paid</dt>
              <dd>{money(paidState)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t pt-1 font-heading text-lg font-semibold">
            <dt>Due</dt>
            <dd>{money(dueMinor)}</dd>
          </div>
        </dl>

        {dueMinor === 0 ? (
          <div className="mt-4 space-y-3">
            <p role="status" className="rounded-md bg-secondary p-3 text-sm">
              Order fully paid{lastChange ? ` · change ${money(lastChange)}` : ""}.
            </p>
            <div className="flex gap-2">
              <a
                href={`/print/receipt/${orderId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border px-3 text-sm"
              >
                Print receipt
              </a>
              {/* Phase 59 — A4 PDF invoice (customer ko email/WhatsApp par bhejne ke liye) */}
              <a
                href={`/api/invoices/${orderId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border px-3 text-sm"
              >
                {tr("PDF invoice")}
              </a>
              {/* Phase 36 — browser dialog ke baghair printer par */}
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px] flex-1"
                onClick={() => void directPrint()}
                disabled={printing}
              >
                <Icon name="receipt" className="me-1.5 size-4" />
                {printing ? tr("Printing…") : tr("Direct print")}
              </Button>
              <Button type="button" className="min-h-[44px] flex-1" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Phase 24 — ek bill, kai log: barabar hisson mein baant kar ek ek hissa lena */}
            <div className="mt-3 rounded-md border p-2">
              <p className="text-xs text-muted-foreground">{tr("Split the bill equally")}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {SPLIT_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    aria-pressed={parts === choice}
                    aria-label={`${choice} ${tr("guests")}`}
                    onClick={() => {
                      const next = parts === choice ? null : choice;
                      setParts(next);
                      const amount = next ? nextShareDue(totalMinor, paidState, next) : dueMinor;
                      setAmountText((amount / 10 ** currencyExponent).toString());
                      setTenderedText("");
                    }}
                    className={`min-h-[40px] min-w-[44px] rounded-md border px-2 text-sm ${
                      parts === choice ? "bg-primary text-primary-foreground" : "bg-card"
                    }`}
                  >
                    {choice}
                  </button>
                ))}
              </div>

              {parts && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="tabular-nums">
                    {`${tr("Guest")} ${sharePosition(totalMinor, paidState, parts)} ${tr("of")} ${parts}`}
                    {paidShares > 0 && (
                      <span className="ms-1 text-xs text-muted-foreground">
                        {`(${paidShares} ${tr("paid")})`}
                      </span>
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-[40px]"
                    onClick={() => {
                      setAmountText((Math.max(nextShare, 1) / 10 ** currencyExponent).toString());
                      setTenderedText("");
                    }}
                  >
                    {`${tr("Take this share")} · ${money(nextShare)}`}
                  </Button>
                </div>
              )}
            </div>

            {/* Phase 29 — item-wise: har guest apni cheez ka paisa de */}
            <div className="mt-3 rounded-md border p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{tr("Pay by item")}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-[40px] px-3 text-xs"
                  onClick={toggleItemMode}
                >
                  {itemMode ? tr("Close") : tr("Pick items")}
                </Button>
              </div>

              {itemMode && (
                <div className="mt-2 space-y-2">
                  {itemsError && <p className="text-xs text-destructive">{itemsError}</p>}

                  {!itemsError && !items && (
                    <p className="text-xs text-muted-foreground">{tr("Loading…")}</p>
                  )}

                  {items && openItems.length === 0 && (
                    <p className="text-xs text-muted-foreground">{tr("Every item is paid already.")}</p>
                  )}

                  {guestDue.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs uppercase tracking-wide text-muted-foreground">
                        {tr("By guest")}
                      </span>
                      {guestDue.map((share) => (
                        <button
                          key={share.label}
                          type="button"
                          onClick={() =>
                            applySelection(
                              selectAll(
                                openItems.filter(
                                  (item) => (item.guestLabel ?? "Shared") === share.label,
                                ),
                              ),
                            )
                          }
                          className="min-h-[44px] rounded-full border px-3 text-xs"
                        >
                          {share.label} · {money(share.dueMinor)}
                        </button>
                      ))}
                    </div>
                  )}

                  {openItems.length > 0 && (
                    <>
                      <ul className="space-y-1">
                        {openItems.map((item) => {
                          const picked = selection[item.id] ?? 0;
                          const unit = item.quantityMilli >= 1000 ? `${item.quantityMilli / 1000}` : `${item.quantityMilli}`;
                          return (
                            <li key={item.id} className="flex min-h-[44px] items-center gap-2 text-sm">
                              <button
                                type="button"
                                aria-pressed={picked > 0}
                                onClick={() => applySelection(toggleItem(selection, item))}
                                className={`flex min-h-[44px] flex-1 items-center justify-between gap-2 rounded-md border px-2 text-start ${
                                  picked > 0 ? "bg-primary/10" : "bg-card"
                                }`}
                              >
                                <span className="min-w-0 truncate">
                                  {item.name}
                                  <span className="ms-1 text-xs text-muted-foreground">x{unit}</span>
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {money(picked > 0 ? selectionAmount(item, picked) : item.totalMinor)}
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`${item.name} −`}
                                onClick={() => applySelection(changeSelection(selection, item, -1000))}
                                className="flex size-9 items-center justify-center rounded-md border"
                              >
                                −
                              </button>
                              <button
                                type="button"
                                aria-label={`${item.name} +`}
                                onClick={() => applySelection(changeSelection(selection, item, 1000))}
                                className="flex size-9 items-center justify-center rounded-md border"
                              >
                                +
                              </button>
                              {/* Phase 33 — ek line do-tin logon mein (aadhi plate) */}
                              <span className="flex gap-1">
                                {SHARE_PARTS.map((parts) => {
                                  const progress = shareProgress(item, parts);
                                  return (
                                    <button
                                      key={parts}
                                      type="button"
                                      aria-label={`${item.name} 1/${parts}`}
                                      title={`${tr("Share")} 1/${parts}`}
                                      onClick={() => applySelection(selectShare(selection, item, parts))}
                                      className={`flex size-9 items-center justify-center rounded-md border text-xs ${
                                        progress.left < progress.parts ? "bg-primary/10" : "bg-card"
                                      }`}
                                    >
                                      {`1/${parts}`}
                                    </button>
                                  );
                                })}
                              </span>
                            </li>
                          );
                        })}
                      </ul>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
                        <span className="text-muted-foreground">
                          {`${chosen.lines} ${tr("items")} · ${money(chosenTotal)}`}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => applySelection(selectAll(openItems))}
                            className="min-h-[36px] rounded-md border px-2"
                          >
                            {tr("Everything")}
                          </button>
                          <button
                            type="button"
                            onClick={() => applySelection({})}
                            className="min-h-[36px] rounded-md border px-2"
                          >
                            {tr("Clear")}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              {methods.map((row) => (
                <button
                  key={row.code}
                  type="button"
                  onClick={() => setMethod(row.code)}
                  aria-pressed={method === row.code}
                  className={`min-h-[48px] rounded-md border px-2 text-sm ${
                    method === row.code ? "bg-primary text-primary-foreground" : "bg-card"
                  }`}
                >
                  {row.name}
                </button>
              ))}
            </div>

            {method === "gift_card" && (
              <div className="mt-3 space-y-1">
                <Label htmlFor="pay-giftcode">{tr("Gift card code")}</Label>
                <Input
                  id="pay-giftcode"
                  value={giftCode}
                  onChange={(event) => setGiftCode(event.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  autoComplete="off"
                  inputMode="text"
                />
                <p className="text-xs text-muted-foreground">
                  {tr("Balance server par check hota hai — card ki poori qeemat nahi katti.")}
                </p>
              </div>
            )}

            <div className="mt-3 space-y-2">
              <Label htmlFor="pay-amount">{tr("Amount")}</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                value={amountText}
                onChange={(event) => setAmountText(event.target.value)}
              />
            </div>

            {method === "cash" && (
              <div className="mt-3 space-y-2">
                <Label htmlFor="pay-tendered">Cash received</Label>
                <Input
                  id="pay-tendered"
                  inputMode="decimal"
                  placeholder={amountText}
                  value={tenderedText}
                  onChange={(event) => setTenderedText(event.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  {cashQuickAmounts(amountMinor, 10 ** currencyExponent).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTenderedText((value / 10 ** currencyExponent).toString())}
                      className="min-h-[44px] rounded-md border px-3 text-sm"
                    >
                      {money(value)}
                    </button>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">
                  Change: <span className="font-medium">{money(changePreview)}</span>
                </p>
              </div>
            )}

            {selected?.requiresProof && (
              <div className="mt-3 space-y-2">
                <Label htmlFor="pay-reference">Reference / transaction id</Label>
                <Input
                  id="pay-reference"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  maxLength={120}
                />
                <Label htmlFor="pay-proof">Transfer proof (image or PDF)</Label>
                <input
                  id="pay-proof"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(event) => setProofFile(event.target.files?.[0] ?? null)}
                  className="block min-h-[44px] w-full rounded-md border border-input bg-card p-2 text-sm"
                />
              </div>
            )}

            {error && (
              <p role="alert" className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <Button
              type="button"
              className="mt-4 min-h-[52px] w-full"
              onClick={() => void submit()}
              disabled={busy}
            >
              {busy ? "Saving…" : `Take ${money(amountMinor)}`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

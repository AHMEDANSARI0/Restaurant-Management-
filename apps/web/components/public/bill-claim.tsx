"use client";

import { useCallback, useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { formatMoney } from "@/lib/inventory/format";
import { Icon } from "@/components/icons";
import type { PublicBill } from "@/lib/claims/claims";

type Props = {
  orderToken: string;
  initial: PublicBill | null;
  /** 48.4 — "table" (waiter) ya "online" (website order, restaurant check karta hai). */
  audience?: "table" | "online";
};

const ERROR_TEXT: Record<string, string> = {
  validation_failed: "The details are not valid — try again.",
  too_short: "Transaction ID kam az kam 4 harf ki likhein.",
  too_long: "Transaction ID bohat lambi hai.",
  method: "Payment ka tareeqa chunein.",
  claim_pending: "Is bill par pehle se aik dawa pending hai — waiter ka intezaar karein.",
  reference_used: "Ye transaction ID pehle istemaal ho chuki hai.",
  already_paid: "Ye bill pehle se poora ada hai.",
  cash_not_claimable: "Cash ka claim nahi banta — cash counter par jama hoti hai.",
  too_many_claims: "Bohat dafa koshish — thori dair baad dekhein.",
  not_found: "Bill nahi mila — QR dobara scan karein.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

/**
 * Phase 45.1 — customer ke phone par bill + "main ne pay kar diya".
 * Yahan sirf DAWA banti hai; paisa waiter confirm karne par likha jata hai.
 */
export function BillClaim({ orderToken, initial, audience = "table" }: Props) {
  const tr = useTr();
  const money = useCallback((minor: number) => formatMoney(minor, 0), []);

  const [bill, setBill] = useState<PublicBill | null>(initial);
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState(initial?.methods[0]?.code ?? "wallet_transfer");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/public/claims?token=${orderToken}`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { bill: PublicBill | null };
      if (data.bill) setBill(data.bill);
    } catch {
      // net nahi — purana bill hi rehne dein
    }
  }, [orderToken]);

  // dawa pending ho to har 12 second baad haal dekhein
  useEffect(() => {
    if (bill?.claim?.status !== "pending") return;
    const timer = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(timer);
  }, [bill?.claim?.status, refresh]);

  if (!bill) return null;

  const due = bill.dueMinor;
  const claim = bill.claim;
  const pending = claim?.status === "pending";

  async function submit() {
    setError(null);
    setFlash(null);

    if (reference.trim().length < 4) {
      setError("too_short");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/public/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderToken,
          methodCode: method,
          reference: reference.trim(),
        }),
      });

      const data = (await response.json()) as { ok?: boolean; error?: string };

      if (!response.ok || !data.ok) {
        setError(data.error ?? "failed");
        return;
      }

      setFlash("claim_sent");
      setReference("");
      await refresh();
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-base font-semibold">{tr("Bill")}</h2>
          <p className="text-xs text-muted-foreground">
            {tr("Order")} #{bill.orderNumber}
            {bill.tableLabel ? ` · ${tr("Table")} ${bill.tableLabel}` : ""}
          </p>
        </div>
        <div className="text-end">
          <p className="font-heading text-xl font-semibold tabular-nums">{money(due)}</p>
          <p className="text-[11px] text-muted-foreground">
            {bill.paidMinor > 0 ? `${tr("Paid")} ${money(bill.paidMinor)}` : tr("baqi")}
          </p>
        </div>
      </div>

      {claim && (
        <div
          className={`mt-2 rounded-md p-2 text-xs ${
            claim.status === "confirmed"
              ? "bg-emerald-50 text-emerald-900"
              : claim.status === "pending"
                ? "bg-amber-50 text-amber-900"
                : "bg-muted text-muted-foreground"
          }`}
        >
          {claim.status === "pending" && (
            <p className="flex items-center gap-1.5">
              <Icon name="history" className="size-3.5" />
              {audience === "online"
                ? tr("Restaurant aap ki payment check kar raha hai — thora intezaar karein.")
                : tr("Aap ki dawa waiter ko chali gayi — wo check kar raha hai.")}
            </p>
          )}
          {claim.status === "confirmed" && (
            <p className="flex items-center gap-1.5">
              <Icon name="check" className="size-3.5" />
              {tr("Payment mil gayi — shukriya!")}
            </p>
          )}
          {claim.status === "rejected" && (
            <p>
              {tr("Waiter ne dawa mana kar di")}
              {claim.decisionReason ? `: ${claim.decisionReason}` : ""}
            </p>
          )}
          {claim.status === "cancelled" && <p>{tr("Dawa cancel ho gayi.")}</p>}
          {claim.status === "expired" && <p>{tr("Bill badal gaya — dobara check karein.")}</p>}
          <p className="mt-0.5 opacity-80">
            {claim.reference} · {money(claim.amountMinor)}
          </p>
        </div>
      )}

      {!open && !pending && bill.claimAllowed && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-2 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-base text-primary-foreground"
        >
          <Icon name="receipt" className="size-4" />
          {tr("Bill dekhein / pay karein")}
        </button>
      )}

      {open && bill.claimAllowed && !pending && (
        <div className="mt-3 flex flex-col gap-2 border-t pt-3">
          <p className="text-xs text-muted-foreground">
            {tr("Pehle apne phone se payment karein (JazzCash / bank / card), phir transaction ID yahan likhein.")}
          </p>

          <div className="flex flex-wrap gap-1.5">
            {bill.methods.map((option) => (
              <button
                key={option.code}
                type="button"
                onClick={() => setMethod(option.code)}
                aria-pressed={method === option.code}
                className={`h-10 rounded-full border px-3 text-xs ${
                  method === option.code ? "bg-foreground text-background" : "bg-card"
                }`}
              >
                {option.name}
              </button>
            ))}
          </div>

          <label className="text-xs font-medium">
            {tr("Transaction ID")}
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="JC-12345678"
              maxLength={64}
              className="mt-1 h-12 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>

          <div className="rounded-md bg-muted p-2 text-xs">
            {tr("Aap ne")} <strong className="tabular-nums">{money(due)}</strong> {tr("bhejne hain")}
          </div>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy}
            className="flex min-h-[52px] items-center justify-center rounded-md bg-primary px-4 text-base text-primary-foreground disabled:opacity-50"
          >
            {busy ? tr("Bhej rahe hain…") : tr("Main ne pay kar diya")}
          </button>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-[40px] text-sm text-muted-foreground underline"
          >
            {tr("Band karein")}
          </button>

          <p className="text-[11px] text-muted-foreground">
            {tr("Paisa tab tak confirm nahi hota jab tak waiter apne phone par check kar ke confirm na kare.")}
          </p>
        </div>
      )}

      {flash === "claim_sent" && (
        <p role="status" className="mt-2 text-xs text-emerald-700">
          {tr("Dawa bhej di — waiter ko bata dein.")}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {tr(ERROR_TEXT[error] ?? ERROR_TEXT.failed)}
        </p>
      )}

      {!bill.claimAllowed && due <= 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700">
          <Icon name="check" className="size-3.5" />
          {tr("Ye bill poora ada ho chuka hai.")}
        </p>
      )}
    </section>
  );
}

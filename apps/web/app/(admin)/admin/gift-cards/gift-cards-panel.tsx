"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import type { GiftCardListRow } from "@/lib/giftcards/data";

const rupees = (minor: number) => `Rs ${Math.round(minor / 100).toLocaleString("en-PK")}`;

export function GiftCardsPanel({
  cards,
  summary,
  canIssue,
}: {
  cards: GiftCardListRow[];
  summary: { cards: number; outstandingMinor: number; active: number };
  canIssue: boolean;
}) {
  const tr = useTr();
  const router = useRouter();

  const [amountText, setAmountText] = useState("1000");
  const [count, setCount] = useState(1);
  const [expiresOn, setExpiresOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<Array<{ code: string; masked: string }>>([]);

  async function issue() {
    const amount = Math.round(Number(amountText) * 100);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError(tr("Enter the card amount."));
      return;
    }

    setBusy(true);
    setError(null);
    setIssued([]);

    const response = await fetch("/api/admin/giftcards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "issue",
        amountMinor: amount,
        count,
        expiresOn: expiresOn || null,
        note: note || null,
      }),
    });
    setBusy(false);

    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      cards?: Array<{ code: string; masked: string }>;
    };

    if (!response.ok || body.ok === false) {
      setError(body.message ?? tr("The gift card could not be issued."));
      return;
    }

    setIssued(body.cards ?? []);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{tr("Cards")}</p>
          <p className="font-heading text-xl font-semibold">{summary.cards}</p>
        </div>
        <div className="rounded-xl border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{tr("Active")}</p>
          <p className="font-heading text-xl font-semibold">{summary.active}</p>
        </div>
        <div className="rounded-xl border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{tr("Balance left")}</p>
          <p className="font-heading text-xl font-semibold">{rupees(summary.outstandingMinor)}</p>
          <p className="text-xs text-muted-foreground">{tr("Ye paisa customer ka hai — sale nahi.")}</p>
        </div>
      </div>

      {canIssue && (
        <section className="rounded-xl border p-4">
          <h2 className="font-heading text-lg font-semibold">{tr("Issue a gift card")}</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <div>
              <Label htmlFor="gc-amount">{tr("Amount (Rs)")}</Label>
              <Input id="gc-amount" inputMode="decimal" value={amountText} onChange={(event) => setAmountText(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="gc-count">{tr("How many")}</Label>
              <Input
                id="gc-count"
                type="number"
                min={1}
                max={20}
                value={count}
                onChange={(event) => setCount(Math.min(20, Math.max(1, Number(event.target.value) || 1)))}
              />
            </div>
            <div>
              <Label htmlFor="gc-expiry">{tr("Expires (optional)")}</Label>
              <Input id="gc-expiry" type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="gc-note">{tr("Note")}</Label>
              <Input id="gc-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Eid gift" />
            </div>
          </div>

          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

          <Button type="button" className="mt-3" disabled={busy} onClick={() => void issue()}>
            {busy ? tr("Issuing…") : tr("Issue cards")}
          </Button>

          {issued.length > 0 && (
            <div className="mt-4 rounded-lg border border-dashed p-3">
              <p className="text-sm font-medium">{tr("Code ab ek dafa dikh raha hai — card par likh lein.")}</p>
              <ul className="mt-2 space-y-1 font-mono text-sm">
                {issued.map((card) => (
                  <li key={card.code}>{card.code}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border p-4">
        <h2 className="font-heading text-lg font-semibold">{tr("Cards")}</h2>
        {cards.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{tr("No gift card yet.")}</p>
        ) : (
          <ul className="mt-3 divide-y">
            {cards.map((card) => (
              <li key={card.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="font-mono">{card.masked}</span>
                <span>
                  {rupees(card.balanceMinor)} / {rupees(card.initialMinor)}
                </span>
                <span className="text-muted-foreground">
                  {card.expiresOn ? `${tr("Expires")} ${card.expiresOn}` : tr("No expiry")}
                </span>
                <Badge variant={card.isActive && card.balanceMinor > 0 ? "secondary" : "outline"}>
                  {card.isActive ? (card.balanceMinor > 0 ? tr("Active") : tr("Empty")) : tr("Blocked")}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

/**
 * Phase 58 — deals ka editor.
 *
 * Combo: kuch items + ek bundle price. Happy hour: percent + din + waqt.
 * Bachat ka hisaab POS par server karta hai (`/api/pos/deals`), yahan sirf rule
 * bantay hain.
 */

export type DealView = {
  id: string;
  name: string;
  kind: "combo" | "happy_hour";
  priceMinor: number | null;
  percentBps: number | null;
  weekday: number | null;
  startsMinute: number | null;
  endsMinute: number | null;
  isActive: boolean;
  items: Array<{ itemId: string; qty: number }>;
};

export type MenuPick = { id: string; name: string; priceMinor: number };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const rupees = (minor: number | null) => (minor === null ? "—" : `Rs ${Math.round(minor / 100).toLocaleString("en-PK")}`);

const minuteText = (minute: number | null) =>
  minute === null ? "—" : `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function DealsPanel({
  deals,
  menu,
  canEdit,
}: {
  deals: DealView[];
  menu: MenuPick[];
  canEdit: boolean;
}) {
  const tr = useTr();
  const router = useRouter();

  const [name, setName] = useState("");
  const [kind, setKind] = useState<"combo" | "happy_hour">(menu.length > 0 ? "combo" : "happy_hour");
  const [priceText, setPriceText] = useState("");
  const [percentText, setPercentText] = useState("10");
  const [weekday, setWeekday] = useState(0);
  const [startText, setStartText] = useState("17:00");
  const [endText, setEndText] = useState("19:00");
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameById = useMemo(() => new Map(menu.map((row) => [row.id, row.name])), [menu]);

  const toMinutes = (text: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
  };

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/deals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!response.ok || payload.ok === false) {
      setError(payload.message ?? tr("The deal could not be saved."));
      return;
    }
    router.refresh();
  }

  async function create() {
    if (name.trim().length < 2) {
      setError(tr("Give the deal a name."));
      return;
    }

    if (kind === "combo") {
      const items = Object.entries(picked)
        .filter(([, qty]) => qty > 0)
        .map(([itemId, qty]) => ({ itemId, qty }));
      if (items.length < 2) {
        setError(tr("A combo needs at least two items."));
        return;
      }
      const price = Math.round(Number(priceText) * 100);
      if (!Number.isFinite(price) || price <= 0) {
        setError(tr("Enter the bundle price."));
        return;
      }
      await send({ action: "save", name: name.trim(), kind, priceMinor: price, isActive: true, items });
      return;
    }

    const start = toMinutes(startText);
    const end = toMinutes(endText);
    if (start === null || end === null) {
      setError(tr("Time 24-hour format mein likhein (17:00)."));
      return;
    }
    const percent = Number(percentText);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      setError(tr("Percent 1 se 100 ke beech ho."));
      return;
    }

    await send({
      action: "save",
      name: name.trim(),
      kind,
      percentBps: Math.round(percent * 100),
      weekday,
      startsMinute: start,
      endsMinute: end,
      isActive: true,
      items: Object.entries(picked)
        .filter(([, qty]) => qty > 0)
        .map(([itemId, qty]) => ({ itemId, qty })),
    });
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border p-4">
        <h2 className="font-heading text-lg font-semibold">{tr("Active deals")}</h2>
        {deals.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("No deal yet — combo banayein ya happy hour ka waqt set karein.")}
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {deals.map((deal) => (
              <li key={deal.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div>
                  <p className="font-medium">
                    {deal.name}{" "}
                    <Badge variant={deal.isActive ? "default" : "outline"}>
                      {deal.isActive ? tr("On") : tr("Off")}
                    </Badge>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {deal.kind === "combo"
                      ? `${tr("Combo")} · ${rupees(deal.priceMinor)} · ${deal.items
                          .map((item) => `${item.qty}× ${nameById.get(item.itemId) ?? "item"}`)
                          .join(", ")}`
                      : `${tr("Happy hour")} · ${deal.percentBps ? deal.percentBps / 100 : 0}% · ${
                          deal.weekday === null ? "—" : DAYS[deal.weekday]
                        } ${minuteText(deal.startsMinute)}–${minuteText(deal.endsMinute)}`}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void send({ action: "toggle", id: deal.id, isActive: !deal.isActive })}
                    >
                      {deal.isActive ? tr("Turn off") : tr("Turn on")}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => void send({ action: "delete", id: deal.id })}
                    >
                      {tr("Delete")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && (
        <section className="rounded-xl border p-4">
          <h2 className="font-heading text-lg font-semibold">{tr("New deal")}</h2>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="deal-name">{tr("Name")}</Label>
              <Input id="deal-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Chai + samosa combo" />
            </div>
            <div>
              <Label htmlFor="deal-kind">{tr("Type")}</Label>
              <select
                id="deal-kind"
                value={kind}
                onChange={(event) => setKind(event.target.value as "combo" | "happy_hour")}
                className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="combo">{tr("Combo (bundle price)")}</option>
                <option value="happy_hour">{tr("Happy hour (percent off)")}</option>
              </select>
            </div>

            {kind === "combo" ? (
              <div>
                <Label htmlFor="deal-price">{tr("Bundle price (Rs)")}</Label>
                <Input
                  id="deal-price"
                  inputMode="decimal"
                  value={priceText}
                  onChange={(event) => setPriceText(event.target.value)}
                  placeholder="350"
                />
              </div>
            ) : (
              <>
                <div>
                  <Label htmlFor="deal-percent">{tr("Percent off")}</Label>
                  <Input
                    id="deal-percent"
                    inputMode="numeric"
                    value={percentText}
                    onChange={(event) => setPercentText(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="deal-day">{tr("Day")}</Label>
                  <select
                    id="deal-day"
                    value={weekday}
                    onChange={(event) => setWeekday(Number(event.target.value))}
                    className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                  >
                    {DAYS.map((day, index) => (
                      <option key={day} value={index}>
                        {tr(day)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="deal-start">{tr("From")}</Label>
                  <Input id="deal-start" value={startText} onChange={(event) => setStartText(event.target.value)} />
                </div>
                <div>
                  <Label htmlFor="deal-end">{tr("To")}</Label>
                  <Input id="deal-end" value={endText} onChange={(event) => setEndText(event.target.value)} />
                </div>
              </>
            )}
          </div>

          <div className="mt-3">
            <Label>{kind === "combo" ? tr("Items in the combo") : tr("Only these items (khali = poora cart)")}</Label>
            <div className="mt-2 grid max-h-64 gap-2 overflow-auto sm:grid-cols-2">
              {menu.map((item) => (
                <label key={item.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-sm">
                  <span className="truncate">{item.name}</span>
                  <input
                    type="number"
                    min={0}
                    value={picked[item.id] ?? 0}
                    onChange={(event) =>
                      setPicked((prev) => ({ ...prev, [item.id]: Math.max(0, Number(event.target.value) || 0) }))
                    }
                    className="w-16 rounded border bg-background px-1 py-0.5 text-right"
                    aria-label={`${item.name} ${tr("quantity")}`}
                  />
                </label>
              ))}
            </div>
          </div>

          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

          <Button type="button" className="mt-3" disabled={busy} onClick={() => void create()}>
            {busy ? tr("Saving…") : tr("Create deal")}
          </Button>
        </section>
      )}
    </div>
  );
}

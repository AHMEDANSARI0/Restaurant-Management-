"use client";

import { useCallback, useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

/**
 * Phase 58 — printer setup screen.
 *
 * Do cheezein: **printers** (kahan bhejna hai) aur **routes** (kaun sa station
 * kis printer par). Fallback aur "KDS band ho to print" bhi yahin se.
 */

type Printer = {
  id?: string | null;
  name: string;
  kind: "escpos" | "label" | "browser";
  target: string;
  paper: "58mm" | "80mm" | "label40x30";
  charset: "pc437" | "pc864";
  isActive: boolean;
};

type Route = {
  station: string;
  printerId: string;
  fallbackPrinterId: string | null;
  printWhenKdsDown: boolean;
  priority: number;
};

type Setup = { printers: Printer[]; routes: Route[]; kdsDownAuto: boolean };

const STATIONS = ["receipt", "kitchen", "bar", "grill", "bakery", "label"];

const EMPTY: Setup = { printers: [], routes: [], kdsDownAuto: false };

export function PrintPanel({ canEdit }: { canEdit: boolean }) {
  const tr = useTr();
  const [setup, setSetup] = useState<Setup>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/print", { cache: "no-store" });
      if (response.ok) {
        const body = (await response.json()) as Setup;
        setSetup({
          printers: body.printers ?? [],
          routes: body.routes ?? [],
          kdsDownAuto: Boolean(body.kdsDownAuto),
        });
      }
    } catch {
      setError(tr("Could not load the printer settings."));
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    void load();
  }, [load]);

  const addPrinter = () => {
    setSaved(false);
    setSetup((prev) => ({
      ...prev,
      printers: [
        ...prev.printers,
        { name: `Printer ${prev.printers.length + 1}`, kind: "escpos", target: "tcp://192.168.1.50:9100", paper: "80mm", charset: "pc437", isActive: true },
      ],
    }));
  };

  const patchPrinter = (index: number, patch: Partial<Printer>) => {
    setSaved(false);
    setSetup((prev) => ({
      ...prev,
      printers: prev.printers.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  const addRoute = () => {
    const first = setup.printers[0]?.id;
    if (!first) {
      setError(tr("Add and save a printer first."));
      return;
    }
    setSaved(false);
    setSetup((prev) => ({
      ...prev,
      routes: [
        ...prev.routes,
        { station: STATIONS[prev.routes.length % STATIONS.length], printerId: first, fallbackPrinterId: null, printWhenKdsDown: false, priority: 100 },
      ],
    }));
  };

  const patchRoute = (index: number, patch: Partial<Route>) => {
    setSaved(false);
    setSetup((prev) => ({
      ...prev,
      routes: prev.routes.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);

    const response = await fetch("/api/admin/print", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(setup),
    });
    setBusy(false);

    const body = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
    if (!response.ok || body.ok === false) {
      setError(body.message ?? tr("The printer settings could not be saved."));
      return;
    }

    setSaved(true);
    await load();
  }

  if (loading) return <p className="text-sm text-muted-foreground">{tr("Loading printers…")}</p>;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-semibold">{tr("Printers")}</h2>
          {canEdit && (
            <Button type="button" variant="outline" onClick={addPrinter}>
              {tr("Add printer")}
            </Button>
          )}
        </div>

        {setup.printers.length === 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {tr("No printer yet — add one, phir print agent (npm run print:agent) us par bhejega.")}
          </p>
        )}

        <div className="mt-3 space-y-3">
          {setup.printers.map((printer, index) => (
            <div key={printer.id ?? `new-${index}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-6">
              <div className="lg:col-span-2">
                <Label htmlFor={`p-name-${index}`}>{tr("Name")}</Label>
                <Input
                  id={`p-name-${index}`}
                  value={printer.name}
                  disabled={!canEdit}
                  onChange={(event) => patchPrinter(index, { name: event.target.value })}
                />
              </div>
              <div className="lg:col-span-2">
                <Label htmlFor={`p-target-${index}`}>{tr("Address")}</Label>
                <Input
                  id={`p-target-${index}`}
                  value={printer.target}
                  disabled={!canEdit}
                  onChange={(event) => patchPrinter(index, { target: event.target.value })}
                  placeholder="tcp://192.168.1.50:9100"
                />
              </div>
              <div>
                <Label htmlFor={`p-paper-${index}`}>{tr("Paper")}</Label>
                <select
                  id={`p-paper-${index}`}
                  value={printer.paper}
                  disabled={!canEdit}
                  onChange={(event) => patchPrinter(index, { paper: event.target.value as Printer["paper"] })}
                  className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="58mm">58mm</option>
                  <option value="80mm">80mm</option>
                  <option value="label40x30">40×30 label</option>
                </select>
              </div>
              <div>
                <Label htmlFor={`p-charset-${index}`}>{tr("Urdu")}</Label>
                <select
                  id={`p-charset-${index}`}
                  value={printer.charset}
                  disabled={!canEdit}
                  onChange={(event) => patchPrinter(index, { charset: event.target.value as Printer["charset"] })}
                  className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="pc437">{tr("No (English)")}</option>
                  <option value="pc864">{tr("Yes (Urdu)")}</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={printer.isActive}
                  disabled={!canEdit}
                  onChange={(event) => patchPrinter(index, { isActive: event.target.checked })}
                  className="size-4"
                />
                {tr("Active")}
              </label>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-semibold">{tr("Which station goes where")}</h2>
          {canEdit && (
            <Button type="button" variant="outline" onClick={addRoute}>
              {tr("Add route")}
            </Button>
          )}
        </div>

        <p className="mt-1 text-sm text-muted-foreground">
          {tr("Station ka printer band ho to fallback par jata hai; KDS band ho to label printer par token nikalta hai.")}
        </p>

        <div className="mt-3 space-y-3">
          {setup.routes.map((route, index) => (
            <div key={`${route.station}-${index}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <Label htmlFor={`r-station-${index}`}>{tr("Station")}</Label>
                <select
                  id={`r-station-${index}`}
                  value={route.station}
                  disabled={!canEdit}
                  onChange={(event) => patchRoute(index, { station: event.target.value })}
                  className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                >
                  {STATIONS.map((station) => (
                    <option key={station} value={station}>
                      {station}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor={`r-printer-${index}`}>{tr("Printer")}</Label>
                <select
                  id={`r-printer-${index}`}
                  value={route.printerId}
                  disabled={!canEdit}
                  onChange={(event) => patchRoute(index, { printerId: event.target.value })}
                  className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                >
                  {setup.printers.map((printer) => (
                    <option key={printer.id ?? printer.name} value={printer.id ?? ""}>
                      {printer.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor={`r-fallback-${index}`}>{tr("If it is off")}</Label>
                <select
                  id={`r-fallback-${index}`}
                  value={route.fallbackPrinterId ?? ""}
                  disabled={!canEdit}
                  onChange={(event) => patchRoute(index, { fallbackPrinterId: event.target.value || null })}
                  className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="">{tr("Nothing")}</option>
                  {setup.printers.map((printer) => (
                    <option key={printer.id ?? printer.name} value={printer.id ?? ""}>
                      {printer.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={route.printWhenKdsDown}
                  disabled={!canEdit}
                  onChange={(event) => patchRoute(index, { printWhenKdsDown: event.target.checked })}
                  className="size-4"
                />
                {tr("Print if KDS is down")}
              </label>
              <div>
                <Label htmlFor={`r-priority-${index}`}>{tr("Priority")}</Label>
                <Input
                  id={`r-priority-${index}`}
                  type="number"
                  min={1}
                  value={route.priority}
                  disabled={!canEdit}
                  onChange={(event) => patchRoute(index, { priority: Number(event.target.value) || 100 })}
                />
              </div>
            </div>
          ))}
        </div>

        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={setup.kdsDownAuto}
            disabled={!canEdit}
            onChange={(event) => {
              setSaved(false);
              setSetup((prev) => ({ ...prev, kdsDownAuto: event.target.checked }));
            }}
            className="size-4"
          />
          {tr("KDS down ho to khud print karein")}
        </label>
      </section>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {saved && <Badge variant="secondary">{tr("Saved")}</Badge>}

      {canEdit && (
        <Button type="button" disabled={busy} onClick={() => void save()}>
          {busy ? tr("Saving…") : tr("Save printers")}
        </Button>
      )}
    </div>
  );
}

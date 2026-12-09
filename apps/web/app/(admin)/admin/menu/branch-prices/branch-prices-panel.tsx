"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

/**
 * Phase 58 — branch price editor.
 *
 * Sirf tab bheja jata hai jo badla gaya (`dirty`), aur khali karne par row delete
 * hoti hai. Isse base price kabhi ghalti se 0 nahi hoti.
 */

export type PriceRow = {
  itemId: string;
  name: string;
  basePriceMinor: number;
  branchPriceMinor: number | null;
};

const rupees = (minor: number) => `Rs ${Math.round(minor / 100).toLocaleString("en-PK")}`;

export function BranchPricesPanel({
  branchId,
  branches,
  rows,
  canEdit,
}: {
  branchId: string;
  branches: Array<{ id: string; name: string }>;
  rows: PriceRow[];
  canEdit: boolean;
}) {
  const tr = useTr();
  const router = useRouter();

  const initial = useMemo(() => {
    const map: Record<string, string> = {};
    for (const row of rows) {
      map[row.itemId] = row.branchPriceMinor === null ? "" : (row.branchPriceMinor / 100).toString();
    }
    return map;
  }, [rows]);

  const [values, setValues] = useState<Record<string, string>>(initial);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const changed = rows
    .filter((row) => (values[row.itemId] ?? "") !== (initial[row.itemId] ?? ""))
    .map((row) => {
      const text = (values[row.itemId] ?? "").trim();
      const minor = text === "" ? null : Math.round(Number(text) * 100);
      return { itemId: row.itemId, branchPriceMinor: minor };
    });

  const visible = rows.filter((row) => row.name.toLowerCase().includes(filter.trim().toLowerCase()));

  async function save() {
    if (changed.some((row) => row.branchPriceMinor !== null && (!Number.isFinite(row.branchPriceMinor) || row.branchPriceMinor < 0))) {
      setError(tr("A price cannot be negative."));
      return;
    }

    setBusy(true);
    setError(null);
    setMessage(null);

    const response = await fetch("/api/admin/branch-prices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ branchId, changes: changed }),
    });
    setBusy(false);

    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      upserts?: number;
      deletes?: number;
    };

    if (!response.ok || body.ok === false) {
      setError(body.message ?? tr("Could not save."));
      return;
    }

    setMessage(tr("Saved"));
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="branch-pick" className="text-sm font-medium">
            {tr("Branch")}
          </label>
          <select
            id="branch-pick"
            value={branchId}
            onChange={(event) => router.push(`/admin/menu/branch-prices?branch=${event.target.value}`)}
            className="min-h-[44px] w-full rounded-md border bg-background px-2 text-sm"
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-[200px] flex-1">
          <label htmlFor="branch-filter" className="text-sm font-medium">
            {tr("Find item")}
          </label>
          <Input id="branch-filter" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={tr("Chai…")} />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="p-2 font-medium">{tr("Item")}</th>
              <th className="p-2 font-medium">{tr("Base")}</th>
              <th className="p-2 font-medium">{tr("This branch")}</th>
              <th className="p-2 font-medium">{tr("Shown")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const text = values[row.itemId] ?? "";
              const shown = text === "" ? row.basePriceMinor : Math.round(Number(text) * 100);
              return (
                <tr key={row.itemId} className="border-t">
                  <td className="p-2">{row.name}</td>
                  <td className="p-2 text-muted-foreground">{rupees(row.basePriceMinor)}</td>
                  <td className="p-2">
                    <Input
                      value={text}
                      disabled={!canEdit}
                      inputMode="decimal"
                      placeholder={tr("base")}
                      onChange={(event) => setValues((prev) => ({ ...prev, [row.itemId]: event.target.value }))}
                      className="max-w-[120px]"
                      aria-label={`${row.name} ${tr("branch price")}`}
                    />
                  </td>
                  <td className="p-2">
                    {Number.isFinite(shown) ? (
                      <Badge variant={text === "" ? "outline" : "secondary"}>{rupees(shown)}</Badge>
                    ) : (
                      <span className="text-destructive">{tr("Not a number")}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {message && <p className="text-sm text-muted-foreground">{message}</p>}

      {canEdit && (
        <div className="flex items-center gap-3">
          <Button type="button" disabled={busy || changed.length === 0} onClick={() => void save()}>
            {busy ? tr("Saving…") : `${tr("Save")} (${changed.length})`}
          </Button>
          <p className="text-xs text-muted-foreground">
            {tr("Khali chhorein to base price wapas aa jati hai.")}
          </p>
        </div>
      )}
    </div>
  );
}

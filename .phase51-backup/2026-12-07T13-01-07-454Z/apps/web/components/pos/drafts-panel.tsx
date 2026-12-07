"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTr } from "@/lib/i18n/client";
import {
  draftAgeHours,
  isLockedByOther,
  isStaleDraft,
  summaryLabel,
  type DraftSummary,
} from "@/lib/pos/draft-state";

type Props = {
  open: boolean;
  onClose: () => void;
  onRecall: (draft: DraftSummary) => void;
  staleAfterHours?: number;
  deviceId: string;
};

function ageText(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} d`;
}

export function DraftsPanel({ open, onClose, onRecall, staleAfterHours = 24, deviceId }: Props) {
  const tr = useTr();
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/pos/drafts", { cache: "no-store" });
      if (!response.ok) {
        setError(tr("Drafts load nahi hui."));
        return;
      }
      const body = (await response.json()) as { drafts: DraftSummary[] };
      setDrafts(body.drafts ?? []);
    } catch {
      setError(tr("Drafts load nahi hui."));
    }
  }, [tr]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const act = useCallback(
    async (draft: DraftSummary, action: "hold" | "recall" | "abandon") => {
      setBusy(draft.id);
      setError(null);
      try {
        const response =
          action === "abandon"
            ? await fetch(`/api/pos/drafts/${draft.id}`, { method: "DELETE" })
            : await fetch(`/api/pos/drafts/${draft.id}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ status: action === "hold" ? "held" : "draft" }),
              });

        if (!response.ok) {
          setError(tr("Yeh kaam nahi ho saka."));
          return;
        }

        if (action === "recall") onRecall({ ...draft, status: "draft" });
        await load();
      } catch {
        setError(tr("Yeh kaam nahi ho saka."));
      } finally {
        setBusy(null);
      }
    },
    [load, onRecall, tr],
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-lg bg-card p-4 sm:rounded-lg">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-heading text-base font-semibold">{tr("Drafts")}</h2>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
              {tr("Refresh")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {tr("Band karein")}
            </Button>
          </div>
        </div>

        {error && <p className="mb-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{error}</p>}

        {drafts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{tr("Koi draft mojood nahi.")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {drafts.map((draft) => {
              const locked = isLockedByOther({ ...draft, deviceId });
              const stale = isStaleDraft(draft.updatedAt, staleAfterHours);
              return (
                <li key={draft.id} className="rounded-md border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{summaryLabel(draft)}</p>
                      <p className="text-xs text-muted-foreground">
                        {ageText(draftAgeHours(draft.updatedAt))} · {draft.orderType} · v{draft.rowVersion}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="tabular-nums text-sm">{draft.totalMinor / 100}</span>
                      {draft.status === "held" && <Badge variant="secondary">{tr("Hold")}</Badge>}
                      {locked && <Badge variant="destructive">{tr("Doosre device par khula")}</Badge>}
                      {stale && <Badge variant="outline">{tr("Purana")}</Badge>}
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void act(draft, "recall")}
                      disabled={busy === draft.id || locked}
                    >
                      {tr("Kholen")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void act(draft, "hold")}
                      disabled={busy === draft.id || draft.status === "held"}
                    >
                      {tr("Hold karein")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void act(draft, "abandon")}
                      disabled={busy === draft.id}
                    >
                      {tr("Chhor dein")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

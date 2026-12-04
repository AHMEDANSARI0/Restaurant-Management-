"use client";

import { useState } from "react";
import { SERVICE_KINDS, serviceKindLabelKey } from "@/lib/tables/sessions";
import { useTr } from "@/lib/i18n/client";

export function ServiceChips() {
  const tr = useTr();
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const ask = async (kind: string) => {
    setBusy(kind);
    try {
      const response = await fetch("/api/public/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "service", kind }),
      });
      const body = (await response.json().catch(() => ({}))) as { duplicate?: boolean };
      if (response.ok) setSent(body.duplicate ? tr("Already sent — staff is coming") : tr("Sent — staff is coming"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-lg border p-3">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {tr("Need something?")}
      </h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {SERVICE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={busy === kind}
            onClick={() => void ask(kind)}
            className="min-h-[44px] rounded-full border px-3 text-sm"
          >
            {tr(serviceKindLabelKey(kind))}
          </button>
        ))}
      </div>
      {sent ? <p className="mt-2 text-sm text-emerald-700">{sent}</p> : null}
    </section>
  );
}

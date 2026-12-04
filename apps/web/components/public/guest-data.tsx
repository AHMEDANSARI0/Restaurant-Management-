"use client";

import { useState, useTransition } from "react";
import { useTr } from "@/lib/i18n/client";

type Props = {
  orderToken: string;
  exportData: (orderToken: string) => Promise<Record<string, unknown> | null>;
  anonymize: (orderToken: string) => Promise<{ ok: boolean; error?: string }>;
};

/** Apna data — download ya delete (Phase 46.4). */
export function GuestDataPanel({ orderToken, exportData, anonymize }: Props) {
  const tr = useTr();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState<"export" | "anonymize" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function download() {
    setError(null);
    startTransition(async () => {
      const data = await exportData(orderToken);
      if (!data) {
        setError(tr("Data nahi mila — order ka link dobara kholen."));
        return;
      }

      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `order-${orderToken.slice(0, 8)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setDone("export");
    });
  }

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await anonymize(orderToken);
      if (!result.ok) {
        setError(tr("Abhi delete nahi ho sakta — order band hone ke baad try karein."));
        return;
      }
      setDone("anonymize");
    });
  }

  return (
    <section className="rounded-lg border p-3 text-sm">
      <p className="font-medium">{tr("Aap ka data")}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {tr("Apna data download karein, ya naam/phone hata dein — bill aur order history mehfooz rehti hai.")}
      </p>

      {done ? (
        <p role="status" className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">
          {done === "export" ? tr("Data download ho gaya.") : tr("Aap ka naam aur phone hata diya gaya.")}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={download}
          disabled={pending}
          className="min-h-[44px] rounded-md border px-4 disabled:opacity-50"
        >
          {tr("Mera data download")}
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={pending}
          className="min-h-[44px] rounded-md border border-destructive/50 px-4 text-destructive disabled:opacity-50"
        >
          {tr("Mera naam/phone hata dein")}
        </button>
      </div>
    </section>
  );
}

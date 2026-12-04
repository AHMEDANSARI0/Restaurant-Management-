"use client";

import { useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

export function CancelReservation({ token }: { token: string }) {
  const tr = useTr();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/public/reservation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      setState(response.ok ? "done" : "failed");
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  };

  if (state === "done") {
    return <p className="rounded-lg border p-3 text-sm">{tr("Reservation cancelled")}</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant="outline" onClick={() => void cancel()} disabled={busy} className="min-h-[52px]">
        {busy ? tr("Please wait…") : tr("Cancel reservation")}
      </Button>
      {state === "failed" ? (
        <p className="text-sm text-destructive">{tr("Could not cancel — call the restaurant")}</p>
      ) : null}
    </div>
  );
}

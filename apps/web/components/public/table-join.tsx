"use client";

import { useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";

/**
 * Phase 46.5 — table par baithe guest ka join.
 * Signed token hi server ko jata hai (purane `qr_token` browser mein nahi).
 */
export function TableJoin({ token, tableLabel }: { token: string; tableLabel: string }) {
  const tr = useTr();
  const [state, setState] = useState<"checking" | "active" | "idle" | "joining" | "error">("checking");
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    void (async () => {
      try {
        const response = await fetch("/api/public/session", { cache: "no-store" });
        const body = (await response.json().catch(() => ({}))) as { active?: boolean; label?: string };
        if (!alive) return;
        if (body.active) {
          setLabel(body.label ?? null);
          setState("active");
        } else {
          setState("idle");
        }
      } catch {
        if (alive) setState("idle");
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  async function join() {
    setState("joining");
    try {
      const response = await fetch("/api/public/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "join-signed", token }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; label?: string };
      if (!response.ok || !body.ok) {
        setState("error");
        return;
      }
      setLabel(body.label ?? null);
      setState("active");
    } catch {
      setState("error");
    }
  }

  if (state === "checking") return null;

  if (state === "active") {
    return (
      <p className="rounded-lg border border-emerald-600/40 bg-emerald-50 p-2 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
        {tr("You are at {table}", { table: tableLabel })}
        {label ? ` · ${label}` : ""}
      </p>
    );
  }

  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="font-medium">{tr("Table {table}", { table: tableLabel })}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {tr("Join this table to order together and call the waiter with one tap.")}
      </p>
      <button
        type="button"
        onClick={() => void join()}
        disabled={state === "joining"}
        className="mt-2 min-h-[44px] rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {state === "joining" ? tr("Joining…") : tr("Join table")}
      </button>
      {state === "error" ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {tr("Could not join — ask the waiter to open this table.")}
        </p>
      ) : null}
    </div>
  );
}

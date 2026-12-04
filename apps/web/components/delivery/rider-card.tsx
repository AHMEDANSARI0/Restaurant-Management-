"use client";

import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { nextStep, statusLabelKey, type RunStatus } from "@/lib/delivery/runs";

/**
 * Phase 37 — rider ka phone screen.
 *
 * Rider ko PIN ya login nahi: link kholta hai, aik bara button dabata hai.
 * Har button 56px se bara (haath mein, dhoop mein, bina chashme ka).
 */

export type RiderRunView = {
  orderNumber: number;
  status: RunStatus;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  landmark: string | null;
  etaMinutes: number | null;
  restaurantName: string;
  totalText: string;
};

export function RiderCard({
  token,
  run,
  tr,
}: {
  token: string;
  run: RiderRunView;
  tr: (key: string) => string;
}) {
  const [status, setStatus] = useState<RunStatus>(run.status);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const advance = (to: RunStatus) => {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/rider/${token}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: to }),
        });
        const body = (await response.json().catch(() => ({}))) as { status?: string; error?: string };
        if (!response.ok) {
          setError(tr("Halat nahi badli — dobara koshish karein"));
          return;
        }
        setStatus((body.status as RunStatus) ?? to);
      } catch {
        setError(tr("Internet nahi — dobara koshish karein"));
      }
    });
  };

  const step = nextStep(status);
  const callable = run.customerPhone?.replace(/[^\d+]/g, "") ?? null;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 p-4">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-xs text-muted-foreground">{run.restaurantName}</p>
          <h1 className="font-heading text-xl font-semibold">#{run.orderNumber}</h1>
        </div>
        <Badge variant={status === "delivered" ? "secondary" : "outline"} className="text-sm">
          {tr(statusLabelKey(status))}
        </Badge>
      </header>

      <section className="rounded-lg border p-3 text-sm">
        <p className="font-medium">{run.customerName ?? tr("Customer")}</p>
        {run.address ? <p className="mt-1 text-muted-foreground">{run.address}</p> : null}
        {run.landmark ? <p className="text-xs text-muted-foreground">{run.landmark}</p> : null}
        <p className="mt-2 font-heading text-lg font-semibold">{run.totalText}</p>
        {run.etaMinutes ? (
          <p className="text-xs text-muted-foreground">
            {tr("Waqt")}: {run.etaMinutes} min
          </p>
        ) : null}
      </section>

      {error ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">{error}</p>
      ) : null}

      <div className="mt-auto space-y-2">
        {step ? (
          <Button
            type="button"
            className="min-h-[56px] w-full text-base"
            disabled={pending}
            onClick={() => advance(step)}
          >
            {pending ? tr("Ruk jayein…") : tr(statusLabelKey(step))}
          </Button>
        ) : null}

        {callable ? (
          <a
            href={`tel:${callable}`}
            className={buttonVariants({ variant: "outline", className: "min-h-[56px] w-full text-base" })}
          >
            {tr("Customer ko call")}
          </a>
        ) : null}

        {status !== "delivered" && status !== "failed" ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-[44px] w-full"
            disabled={pending}
            onClick={() => advance("failed")}
          >
            {tr("Nahi de saka")}
          </Button>
        ) : null}
      </div>
    </main>
  );
}

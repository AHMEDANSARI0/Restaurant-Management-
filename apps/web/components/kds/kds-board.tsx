"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { elapsedMinutes, isLate, nextKitchenAction } from "@/lib/orders/status";
import type { KitchenTicket } from "@/lib/kds/data";

type Props = {
  initialTickets: KitchenTicket[];
  lateAfterMinutes: number;
  branchId: string;
};

export function KdsBoard({ initialTickets, lateAfterMinutes }: Props) {
  const [tickets, setTickets] = useState<KitchenTicket[]>(initialTickets);
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/kds/tickets", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { tickets: KitchenTicket[] };
      setTickets(data.tickets);
    } catch {
      setErrorText("Connection lost — showing the last known board");
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const advance = useCallback(
    async (ticket: KitchenTicket) => {
      const action = nextKitchenAction(ticket.status);
      if (!action) return;

      setBusy(ticket.orderId);
      setErrorText(null);

      try {
        const response = await fetch(`/api/kds/orders/${ticket.orderId}/status`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: action.to }),
        });

        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          setErrorText(data.error ?? "Could not update the ticket");
          return;
        }

        setTickets((previous) =>
          action.to === "served"
            ? previous.filter((row) => row.orderId !== ticket.orderId)
            : previous.map((row) =>
                row.orderId === ticket.orderId ? { ...row, status: action.to } : row,
              ),
        );
      } catch {
        setErrorText("Network error — the ticket was not updated");
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const columns = [
    { status: "sent_to_kitchen" as const, title: "In kitchen" },
    { status: "ready" as const, title: "Ready to serve" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      {errorText && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {errorText}
        </p>
      )}

      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
        {columns.map((column) => {
          const columnTickets = tickets
            .filter((ticket) => ticket.status === column.status)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

          return (
            <section key={column.status} className="flex min-h-0 flex-col rounded-lg border bg-card">
              <header className="flex items-center justify-between border-b px-3 py-2">
                <h2 className="font-heading text-sm font-semibold">{column.title}</h2>
                <Badge variant="outline">{columnTickets.length}</Badge>
              </header>

              <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
                {columnTickets.length === 0 && (
                  <li className="p-4 text-center text-sm text-muted-foreground">Nothing here</li>
                )}

                {columnTickets.map((ticket) => {
                  const late = isLate(ticket.createdAt, lateAfterMinutes, now);
                  const action = nextKitchenAction(ticket.status);
                  const minutes = elapsedMinutes(ticket.createdAt, now);

                  return (
                    <li
                      key={ticket.orderId}
                      className={`rounded-md border p-3 ${late ? "border-destructive" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-heading text-base font-semibold">
                            #{ticket.orderNumber}
                            {ticket.tableLabel && (
                              <span className="ml-2 text-sm font-normal text-muted-foreground">
                                {ticket.tableLabel}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {ticket.orderType.replace("_", " ")} · {minutes} min
                          </p>
                        </div>
                        {late && <Badge variant="destructive">LATE</Badge>}
                      </div>

                      <ul className="mt-2 space-y-1">
                        {ticket.lines.map((line) => (
                          <li key={line.id} className="text-sm">
                            <span className="font-medium">
                              {(line.quantityMilli / 1000).toString().replace(/\.0$/, "")}×
                            </span>{" "}
                            {line.name}
                            {line.modifiers.length > 0 && (
                              <span className="block text-xs text-muted-foreground">
                                {line.modifiers.join(", ")}
                              </span>
                            )}
                            {line.notes && (
                              <span className="block text-xs italic text-muted-foreground">
                                {line.notes}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>

                      {ticket.notes && (
                        <p className="mt-2 rounded bg-muted p-2 text-xs">{ticket.notes}</p>
                      )}

                      <div className="mt-3 flex gap-2">
                        {action && (
                          <Button
                            type="button"
                            className="min-h-[44px] flex-1"
                            disabled={busy === ticket.orderId}
                            onClick={() => void advance(ticket)}
                          >
                            {busy === ticket.orderId ? "Updating…" : action.label}
                          </Button>
                        )}
                        <a
                          href={`/print/kot/${ticket.orderId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-[44px] items-center justify-center rounded-md border px-3 text-sm"
                        >
                          Print
                        </a>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

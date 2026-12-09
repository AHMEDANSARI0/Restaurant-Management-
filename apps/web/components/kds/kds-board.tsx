"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { nextKitchenAction } from "@/lib/orders/status";
import type { KitchenLine, KitchenTicket } from "@/lib/kds/data";
import { heldLines, nextCourseToFire } from "@/lib/pos/courses";
import { useTr } from "@/lib/i18n/client";
import {
  filterTicketsForStation,
  stationCounts,
  stationsInLines,
  STATIONS,
  type StationFilter,
} from "@/lib/kds/stations";
import { recallTarget, stageForOrderStatus } from "@/lib/kds/stage";
import { groupByRound } from "@/lib/kds/rounds";
import { lateCount, shouldChime, sortTickets, ticketAgeMinutes, urgency } from "@/lib/kds/timers";

type Props = {
  initialTickets: KitchenTicket[];
  lateAfterMinutes: number;
  branchId: string;
};

/**
 * Phase 56 — ek line. Round grouping ke sath bhi yehi component chalta hai,
 * is liye line ka look dono jagah bilkul same rehta hai.
 */
function TicketLine({ line, tr }: { line: KitchenLine; tr: (source: string) => string }) {
  return (
    <li className={`text-sm ${line.course > 1 && !line.firedAt ? "opacity-50" : ""}`}>
      {line.course > 1 && (
        <span className="mr-1 rounded bg-muted px-1 text-[10px] uppercase text-muted-foreground">
          {`C${line.course}${line.firedAt ? "" : ` · ${tr("hold")}`}`}
        </span>
      )}
      <span className="font-medium">
        {(line.quantityMilli / 1000).toString().replace(/\.0$/, "")}×
      </span>{" "}
      {line.name}
      {line.allergens.length > 0 && (
        <span className="ml-1 rounded bg-destructive/15 px-1 text-[10px] font-semibold uppercase text-destructive">
          {line.allergens.join(", ")}
        </span>
      )}
      {line.modifiers.length > 0 && (
        <span className="block text-xs text-muted-foreground">{line.modifiers.join(", ")}</span>
      )}
      {line.notes && <span className="block text-xs italic text-muted-foreground">{line.notes}</span>}
    </li>
  );
}

const POLL_MS = 5_000;
const STATION_KEY = "kds.station";
const SOUND_KEY = "kds.sound";

/** Ek chhoti beep — kitchen mein sunai de, magar phone na chhine. */
function chime(): void {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const context = new Ctx();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.36);
  } catch {
    /* audio blocked — koi masla nahi */
  }
}

export function KdsBoard({ initialTickets, lateAfterMinutes }: Props) {
  const tr = useTr();
  const [tickets, setTickets] = useState<KitchenTicket[]>(initialTickets);
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState<string | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [station, setStation] = useState<StationFilter>("all");
  const [soundOn, setSoundOn] = useState(false);
  const [live, setLive] = useState(false);
  const seenIds = useRef<string[]>(initialTickets.map((ticket) => ticket.orderId));

  // Phase 53 — station aur sound yaad rehte hain (kitchen ki screen har roz wahi hoti hai).
  useEffect(() => {
    const savedStation = window.localStorage.getItem(STATION_KEY);
    if (savedStation) setStation(savedStation as StationFilter);
    setSoundOn(window.localStorage.getItem(SOUND_KEY) === "1");
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const applyTickets = useCallback((next: KitchenTicket[]) => {
    setTickets(next);
    if (shouldChime(seenIds.current, next.map((ticket) => ticket.orderId))) {
      if (window.localStorage.getItem(SOUND_KEY) === "1") chime();
    }
    seenIds.current = next.map((ticket) => ticket.orderId);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/kds/tickets", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { tickets: KitchenTicket[] };
      applyTickets(data.tickets);
    } catch {
      setErrorText(tr("Rabta toot gaya — purana board dikh raha hai."));
    }
  }, [applyTickets, tr]);

  /**
   * Phase 53 — live feed. SSE kaam kare to achha; na kare (ya beech mein toot jaye) to
   * khud polling par gir jata hai. Kitchen kabhi khali screen nahi dekhti.
   */
  useEffect(() => {
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    const startPolling = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => void refresh(), POLL_MS);
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    try {
      source = new EventSource("/api/kds/stream");
      source.addEventListener("open", () => {
        if (closed) return;
        setLive(true);
        stopPolling();
      });
      source.addEventListener("tickets", (event) => {
        if (closed) return;
        setLive(true);
        try {
          applyTickets(JSON.parse((event as MessageEvent).data) as KitchenTicket[]);
        } catch {
          /* ignore bad frame */
        }
      });
      source.addEventListener("stream-error", () => {
        if (!closed) setLive(false);
      });
      source.addEventListener("error", () => {
        if (closed) return;
        setLive(false);
        startPolling();
      });
    } catch {
      startPolling();
    }

    return () => {
      closed = true;
      source?.close();
      stopPolling();
    };
  }, [applyTickets, refresh]);

  const fireCourse = useCallback(
    async (ticket: KitchenTicket, course: number) => {
      setBusy(ticket.orderId);
      setErrorText(null);
      try {
        const response = await fetch("/api/kds/courses/fire", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId: ticket.orderId, courseNo: course }),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          setErrorText(data.error ?? tr("Course fire nahi hui"));
          return;
        }
        await refresh();
      } catch {
        setErrorText(tr("Rabta ka masla — course fire nahi hui"));
      } finally {
        setBusy(null);
      }
    },
    [refresh, tr],
  );

  const printKot = useCallback(
    async (ticket: KitchenTicket) => {
      setPrinting(ticket.orderId);
      try {
        await fetch("/api/print/escpos", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "kot", orderId: ticket.orderId }),
        });
      } catch {
        setErrorText(tr("Printer javab nahi de raha — print agent chal raha hai?"));
      } finally {
        setPrinting(null);
      }
    },
    [tr],
  );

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
          setErrorText(data.error ?? tr("Ticket update nahi hua"));
          return;
        }
        setTickets((previous) =>
          action.to === "served"
            ? previous.filter((row) => row.orderId !== ticket.orderId)
            : previous.map((row) => (row.orderId === ticket.orderId ? { ...row, status: action.to } : row)),
        );
      } catch {
        setErrorText(tr("Rabta ka masla — ticket update nahi hua"));
      } finally {
        setBusy(null);
      }
    },
    [tr],
  );

  // Phase 53 — recall: ghalti se bump ho gaya to ek qadam peeche (server check karta hai).
  const [recalling, setRecalling] = useState<string | null>(null);
  const recall = useCallback(
    async (ticket: KitchenTicket) => {
      const from = stageForOrderStatus(ticket.status, ticket.orderType as "dine_in");
      const target = recallTarget(from, ticket.orderType as "dine_in");
      if (!target) {
        setErrorText(tr("Is ticket ko peeche nahi le ja sakte."));
        return;
      }
      setRecalling(ticket.orderId);
      try {
        const response = await fetch(`/api/kds/orders/${ticket.orderId}/stage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stage: target, reason: "kds:recall" }),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          setErrorText(data.error ?? tr("Recall nahi hua"));
          return;
        }
        await refresh();
      } catch {
        setErrorText(tr("Recall nahi hua"));
      } finally {
        setRecalling(null);
      }
    },
    [refresh, tr],
  );

  const setPriority = useCallback(
    async (ticket: KitchenTicket) => {
      setBusy(ticket.orderId);
      try {
        const response = await fetch(`/api/kds/orders/${ticket.orderId}/priority`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ priority: !ticket.priority }),
        });
        if (!response.ok) {
          setErrorText(tr("Rush flag nahi badla"));
          return;
        }
        setTickets((previous) =>
          previous.map((row) =>
            row.orderId === ticket.orderId ? { ...row, priority: !ticket.priority } : row,
          ),
        );
      } catch {
        setErrorText(tr("Rush flag nahi badla"));
      } finally {
        setBusy(null);
      }
    },
    [tr],
  );

  const visible = useMemo(() => filterTicketsForStation(tickets, station), [tickets, station]);
  const counts = useMemo(() => stationCounts(tickets), [tickets]);
  const columns = [
    { status: "sent_to_kitchen" as const, title: tr("In kitchen") },
    { status: "ready" as const, title: tr("Ready to serve") },
  ];

  const stationLabel = (value: StationFilter) =>
    value === "all" ? tr("All stations") : tr(value.charAt(0).toUpperCase() + value.slice(1));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      {errorText && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {errorText}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setStation("all");
            window.localStorage.setItem(STATION_KEY, "all");
          }}
          aria-pressed={station === "all"}
          className={`min-h-[44px] rounded-md border px-3 text-sm ${
            station === "all" ? "bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          {stationLabel("all")} · {counts.all}
        </button>

        {STATIONS.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setStation(value);
              window.localStorage.setItem(STATION_KEY, value);
            }}
            aria-pressed={station === value}
            disabled={counts[value] === 0}
            className={`min-h-[44px] rounded-md border px-3 text-sm disabled:opacity-40 ${
              station === value ? "bg-primary text-primary-foreground" : "bg-card"
            }`}
          >
            {stationLabel(value)} · {counts[value]}
          </button>
        ))}

        <div className="ms-auto flex items-center gap-2">
          <Badge variant={live ? "secondary" : "destructive"}>
            {live ? tr("Live") : tr("Polling")}
          </Badge>
          <Badge variant="outline">
            {lateCount(visible, now, lateAfterMinutes)} {tr("late")}
          </Badge>
          <button
            type="button"
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              window.localStorage.setItem(SOUND_KEY, next ? "1" : "0");
              if (next) chime();
            }}
            aria-pressed={soundOn}
            className="min-h-[44px] rounded-md border px-3 text-sm"
          >
            {soundOn ? tr("Awaaz on") : tr("Awaaz off")}
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
        {columns.map((column) => {
          const columnTickets = sortTickets(visible.filter((ticket) => ticket.status === column.status));

          return (
            <section key={column.status} className="flex min-h-0 flex-col rounded-lg border bg-card">
              <header className="flex items-center justify-between border-b px-3 py-2">
                <h2 className="font-heading text-sm font-semibold">{column.title}</h2>
                <Badge variant="outline">{columnTickets.length}</Badge>
              </header>

              <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
                {columnTickets.length === 0 && (
                  <li className="p-4 text-center text-sm text-muted-foreground">{tr("Yahan kuch nahi")}</li>
                )}

                {columnTickets.map((ticket) => {
                  const minutes = ticketAgeMinutes(ticket.createdAt, now);
                  const state = urgency(minutes, lateAfterMinutes);
                  const action = nextKitchenAction(ticket.status);
                  const stations = stationsInLines(ticket.lines);
                  const border =
                    state === "critical"
                      ? "border-destructive border-2"
                      : state === "late"
                        ? "border-destructive"
                        : state === "warn"
                          ? "border-foreground/30"
                          : "";

                  return (
                    <li
                      key={ticket.orderId}
                      className={`rounded-md border p-3 ${border} ${ticket.priority ? "bg-muted/60" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-heading text-base font-semibold">
                            #{ticket.orderNumber}
                            {ticket.tableLabel && (
                              <span className="ml-2 text-sm font-normal text-muted-foreground">
                                {ticket.tableLabel}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {ticket.orderType.replace("_", " ")} · {minutes} {tr("min")}
                            {stations.length > 1 ? ` · ${stations.join(", ")}` : ""}
                          </p>
                          {ticket.requestedFor && (
                            <p className="text-xs font-medium text-foreground">
                              {tr("Chaha gaya waqt")}:{" "}
                              {new Date(ticket.requestedFor).toLocaleTimeString("en-PK", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {ticket.priority && <Badge variant="destructive">{tr("Rush")}</Badge>}
                          {state !== "fresh" && (
                            <Badge variant={state === "warn" ? "secondary" : "destructive"}>
                              {state === "critical" ? tr("Bohat late") : state === "late" ? tr("Late") : tr("Waqt")}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {groupByRound(ticket.lines).length <= 1 ? (
                        <ul className="mt-2 space-y-1">
                          {ticket.lines.map((line) => (
                            <TicketLine key={line.id} line={line} tr={tr} />
                          ))}
                        </ul>
                      ) : (
                        <div className="mt-2 space-y-2">
                          {groupByRound(ticket.lines).map((group) => (
                            <div key={group.round}>
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                {group.isCurrent
                                  ? tr("Round {n} — now", { n: group.round })
                                  : tr("Round {n}", { n: group.round })}
                              </p>
                              <ul className="space-y-1">
                                {group.lines.map((line) => (
                                  <TicketLine key={line.id} line={line} tr={tr} />
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}

                      {ticket.notes && <p className="mt-2 rounded bg-muted p-2 text-xs">{ticket.notes}</p>}

                      {nextCourseToFire(ticket.lines) !== null && (
                        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-muted p-2">
                          <span className="text-xs">
                            {`${tr("Course")} ${nextCourseToFire(ticket.lines)} · ${heldLines(ticket.lines).length} ${tr("held")}`}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-[40px]"
                            disabled={busy === ticket.orderId}
                            onClick={() => void fireCourse(ticket, nextCourseToFire(ticket.lines) as number)}
                          >
                            {`${tr("Fire course")} ${nextCourseToFire(ticket.lines)}`}
                          </Button>
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap gap-2">
                        {action && (
                          <Button
                            type="button"
                            className="min-h-[44px] flex-1"
                            disabled={busy === ticket.orderId}
                            onClick={() => void advance(ticket)}
                          >
                            {busy === ticket.orderId ? tr("Update ho raha hai…") : action.label}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-[44px]"
                          disabled={busy === ticket.orderId}
                          onClick={() => void setPriority(ticket)}
                          title={tr("Rush flag")}
                        >
                          {ticket.priority ? tr("Rush hatao") : tr("Rush")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-[44px]"
                          disabled={recalling === ticket.orderId}
                          onClick={() => void recall(ticket)}
                          title={tr("Ek qadam peeche")}
                        >
                          {tr("Recall")}
                        </Button>
                        <button
                          type="button"
                          onClick={() => void printKot(ticket)}
                          disabled={printing === ticket.orderId}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-md border px-3 text-sm"
                        >
                          {printing === ticket.orderId ? tr("Printing…") : tr("Direct print")}
                        </button>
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

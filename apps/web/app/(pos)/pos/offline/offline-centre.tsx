"use client";

import { useCallback, useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { outboxSummary, resolveConflictOp, type OfflineOp } from "@/lib/offline/op";
import { choicesFor, type ConflictChoice } from "@/lib/offline/conflict";
import { replayOutbox } from "@/lib/offline/replay";
import {
  deletePrintJob,
  readDeviceLock,
  readDraftMirror,
  readOps,
  readPrintQueue,
  writeOps,
} from "@/lib/offline/store";
import { mirrorKey, mirrorSummary, type MirrorSnapshot } from "@/lib/offline/draft-mirror";
import { claimVerdict, remainingMs, type DeviceLock } from "@/lib/offline/device-lock";
import { printQueueSummary } from "@/lib/print/queue-core";
import { duePrints, markPrintDone, markPrinting } from "@/lib/print/queue-core";
import { deviceId } from "@/components/pos/use-draft-sync";

/**
 * Phase 56 — offline centre.
 *
 * Yahan sab kuch ek jagah: kya bhejna baqi hai, kya takra gaya (conflict),
 * kaun sa print ruka hua hai, cart ka local mirror, aur device lock.
 * Har button ka asar foran dikhta hai — koi chhupi hui cheez nahi.
 */

type Props = {
  tenantId: string;
  draftId: string | null;
};

const OP_LABELS: Record<string, string> = {
  "order.create": "Order",
  "payment.record": "Payment",
  "line.void": "Line void",
  "shift.open": "Shift open",
  "shift.close": "Shift close",
};

export function OfflineCentre({ tenantId, draftId }: Props) {
  const tr = useTr();
  const [ops, setOps] = useState<OfflineOp[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [prints, setPrints] = useState<{ queued: number; failed: number; pending: boolean }>({
    queued: 0,
    failed: 0,
    pending: false,
  });
  const [mirror, setMirror] = useState<MirrorSnapshot | null>(null);
  const [lock, setLock] = useState<DeviceLock | null>(null);

  const load = useCallback(async () => {
    const [nextOps, printJobs] = await Promise.all([readOps(), readPrintQueue()]);
    setOps(nextOps);
    const summary = printQueueSummary(printJobs, Date.now());
    setPrints({ queued: summary.queued, failed: summary.failed, pending: summary.pending });
    setMirror(await readDraftMirror(mirrorKey(tenantId, deviceId())).catch(() => null));
    if (draftId) setLock(await readDeviceLock(draftId).catch(() => null));
  }, [tenantId, draftId]);

  useEffect(() => {
    setOnline(navigator.onLine !== false);
    void load();
    const timer = window.setInterval(load, 10_000);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [load]);

  const send = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await replayOutbox();
      setMessage(
        tr("Bheja gaya: {sent} · fail: {failed} · conflict: {conflict}", {
          sent: outcome.synced,
          failed: outcome.failed,
          conflict: outcome.conflicts,
        }),
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  const decide = async (op: OfflineOp, choice: ConflictChoice) => {
    const next = resolveConflictOp(ops, op.id, choice, Date.now());
    await writeOps(next);
    setOps(next);
    if (choice !== "keep_server") await replayOutbox();
    await load();
  };

  const retryPrints = async () => {
    const jobs = await readPrintQueue();
    const due = duePrints(jobs, Date.now());
    for (const job of due) {
      try {
        await fetch("/api/print/escpos", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: job.payload,
        });
        await markPrintDone(jobs, job.id);
        await deletePrintJob(job.id);
      } catch {
        await markPrinting(jobs, job.id);
      }
    }
    await load();
  };

  const summary = outboxSummary(ops, Date.now());
  const mirrorInfo = mirrorSummary(mirror, Date.now());
  const lockVerdict = draftId ? claimVerdict(lock, deviceId(), Date.now()) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={online ? "secondary" : "destructive"}>
          {online ? tr("Online") : tr("Offline")}
        </Badge>
        <Badge variant="outline">
          {tr("Bhejne baqi")}: {summary.queued + summary.failed + summary.conflicts}
        </Badge>
        <Badge variant="outline">
          {tr("Prints")}: {prints.queued + prints.failed}
        </Badge>
        <Button className="min-h-[44px]" onClick={send} disabled={busy || !online}>
          {busy ? tr("Bhej rahe hain…") : tr("Ab bhejo")}
        </Button>
      </div>

      {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{tr("Offline outbox")}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {ops.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Queue khali hai")}</p>
          ) : (
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="py-2 pr-3 font-medium">{tr("Kaam")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Halat")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Koshishein")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Wajah")}</th>
                  <th className="py-2 pr-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {ops.map((op) => (
                  <tr key={op.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{tr(OP_LABELS[op.kind] ?? op.kind)}</td>
                    <td className="py-2 pr-3">
                      <Badge
                        variant={
                          op.state === "conflict" ? "destructive" : op.state === "synced" ? "secondary" : "outline"
                        }
                      >
                        {op.state}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{op.attempts}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{op.lastError ?? "—"}</td>
                    <td className="py-2 pr-3">
                      {op.state === "conflict" ? (
                        <span className="flex flex-wrap gap-1">
                          {choicesFor(op.kind).map((choice) => (
                            <Button
                              key={choice}
                              size="sm"
                              variant={choice === "keep_local" ? "default" : "outline"}
                              className="min-h-[32px]"
                              onClick={() => decide(op, choice)}
                            >
                              {choice === "keep_local"
                                ? tr("Mera rakho")
                                : choice === "keep_server"
                                  ? tr("Server wala rakho")
                                  : tr("Dobara bhejo")}
                            </Button>
                          ))}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Cart mirror")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            <span>
              {tr("Lines")}: {mirrorInfo.lines}
            </span>
            <span className="text-muted-foreground">
              {tr("Kitne minute purana")}: {mirrorInfo.ageMinutes}
            </span>
            {mirrorInfo.stale ? (
              <span className="text-destructive">{tr("Purana hai — wapas nahi aayega")}</span>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Device lock")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            {!draftId || !lockVerdict ? (
              <span className="text-muted-foreground">{tr("Koi draft khula nahi")}</span>
            ) : (
              <>
                <span>
                  {lockVerdict === "mine"
                    ? tr("Ye draft isi device par hai")
                    : lockVerdict === "other_online"
                      ? tr("Doosre device ke paas hai")
                      : lockVerdict === "other_stale"
                        ? tr("Purana device offline tha — le sakte hain")
                        : tr("Draft free hai")}
                </span>
                {lock ? (
                  <span className="text-muted-foreground">
                    {tr("Lease baqi")}: {Math.round(remainingMs(lock, Date.now()) / 1000)}s
                  </span>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Print queue")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <span>
              {tr("Ruke hue")}: {prints.queued} · {tr("Fail")}: {prints.failed}
            </span>
            <Button variant="outline" className="min-h-[44px]" onClick={retryPrints} disabled={!prints.pending}>
              {tr("Print dobara bhejo")}
            </Button>
            <span className="text-muted-foreground">{tr("Printer band ho to bill yahan rukta hai")}</span>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

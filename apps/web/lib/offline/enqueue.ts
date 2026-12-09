"use client";

import { createOp, type OfflineOp, type OfflineOpKind } from "@/lib/offline/op";
import { createPrintJob, type PrintJob, type PrintJobKind } from "@/lib/print/queue-core";
import { readOps, readPrintQueue, writeOp, writePrintJob } from "@/lib/offline/store";

/**
 * Phase 56 — offline hone par kaam queue mein daalna.
 *
 * POS terminal order pehle se queue karta hai (v1 `order-queue`). Payments, line
 * void, shift aur print yahan se jate hain. Ek hi jagah rakha gaya hai taake
 * har screen apna alag queue na banaye.
 */

export function newOpId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function enqueueOp(input: {
  kind: OfflineOpKind;
  deviceId: string;
  orderKey?: string | null;
  payload: unknown;
}): Promise<OfflineOp> {
  const op = createOp({
    id: newOpId(),
    kind: input.kind,
    deviceId: input.deviceId,
    orderKey: input.orderKey ?? null,
    payload: JSON.stringify(input.payload),
    now: Date.now(),
  });
  await writeOp(op);
  return op;
}

/** Payment jo offline hui — cashier ko batana hota hai ke "save ho gayi". */
export async function enqueueOfflinePayment(input: {
  deviceId: string;
  orderId: string;
  payload: Record<string, unknown>;
}): Promise<OfflineOp> {
  return enqueueOp({
    kind: "payment.record",
    deviceId: input.deviceId,
    orderKey: input.orderId,
    payload: input.payload,
  });
}

export async function enqueueOfflineLineVoid(input: {
  deviceId: string;
  draftId: string;
  lineId: string;
  reason: string;
  managerPin: boolean;
}): Promise<OfflineOp> {
  return enqueueOp({
    kind: "line.void",
    deviceId: input.deviceId,
    orderKey: input.draftId,
    payload: {
      draftId: input.draftId,
      action: "void-line",
      lineId: input.lineId,
      reason: input.reason,
      managerPin: input.managerPin,
    },
  });
}

/** Printer ya print service band — bill queue mein. */
export async function enqueuePrintJob(input: {
  kind: PrintJobKind;
  ref: string;
  payload: unknown;
  copies?: number;
}): Promise<PrintJob> {
  const job = createPrintJob({
    id: newOpId(),
    kind: input.kind,
    ref: input.ref,
    payload: JSON.stringify(input.payload),
    copies: input.copies,
    now: Date.now(),
  });
  const queue = await readPrintQueue();
  if (queue.some((existing) => existing.ref === job.ref && existing.state !== "failed")) {
    return queue.find((existing) => existing.ref === job.ref) ?? job;
  }
  await writePrintJob(job);
  return job;
}

/** Screen ke liye: kitna kaam queue mein hai. */
export async function offlineCounts(): Promise<{ ops: number; prints: number }> {
  const [ops, prints] = await Promise.all([readOps(), readPrintQueue()]);
  return {
    ops: ops.filter((op) => op.state !== "synced").length,
    prints: prints.filter((job) => job.state !== "done").length,
  };
}

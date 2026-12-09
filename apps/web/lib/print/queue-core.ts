/**
 * Phase 56 — offline print queue.
 *
 * Printer/print service band ho ya laptop offline ho, bill print zaya nahi hota:
 * job queue mein rehti hai aur baad mein chali jati hai. Har job ek `ref` par
 * dedupe hoti hai (ek order ka bill do dafa print na ho).
 */

export type PrintJobKind = "bill" | "kds" | "z-report" | "receipt-copy";
export type PrintJobState = "queued" | "printing" | "done" | "failed";

export type PrintJob = {
  id: string;
  kind: PrintJobKind;
  /** Dedupe key — misal taur par `bill:<orderId>`. */
  ref: string;
  payload: string;
  copies: number;
  state: PrintJobState;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  lastError: string | null;
};

export const MAX_PRINT_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 3_000;
const MAX_BACKOFF_MS = 60_000;

export function printBackoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

export function createPrintJob(input: {
  id: string;
  kind: PrintJobKind;
  ref: string;
  payload: string;
  copies?: number;
  now: number;
}): PrintJob {
  return {
    id: input.id,
    kind: input.kind,
    ref: input.ref,
    payload: input.payload,
    copies: Math.max(1, Math.min(5, Math.trunc(input.copies ?? 1))),
    state: "queued",
    attempts: 0,
    nextAttemptAt: input.now,
    createdAt: input.now,
    lastError: null,
  };
}

/** Wahi ref dobara queue nahi hota (printer band tha, cashier ne phir print dabaya). */
export function enqueuePrint(queue: readonly PrintJob[], job: PrintJob): PrintJob[] {
  if (queue.some((existing) => existing.ref === job.ref && existing.state !== "failed")) {
    return [...queue];
  }
  return [...queue, job];
}

export function duePrints(queue: readonly PrintJob[], now: number): PrintJob[] {
  return queue
    .filter((job) => (job.state === "queued" || job.state === "failed") && job.nextAttemptAt <= now)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function markPrinting(queue: readonly PrintJob[], id: string): PrintJob[] {
  return queue.map((job) => (job.id === id ? { ...job, state: "printing" as const } : job));
}

export function markPrintDone(queue: readonly PrintJob[], id: string): PrintJob[] {
  return queue.filter((job) => job.id !== id);
}

export function markPrintFailed(
  queue: readonly PrintJob[],
  id: string,
  error: string,
  now: number,
): PrintJob[] {
  return queue.map((job) => {
    if (job.id !== id) return job;
    const attempts = job.attempts + 1;
    return {
      ...job,
      attempts,
      state: attempts >= MAX_PRINT_ATTEMPTS ? ("failed" as const) : ("queued" as const),
      nextAttemptAt: now + printBackoffMs(attempts),
      lastError: error,
    };
  });
}

export type PrintQueueSummary = {
  queued: number;
  printing: number;
  failed: number;
  nextRetryMs: number;
  pending: boolean;
};

export function printQueueSummary(queue: readonly PrintJob[], now: number): PrintQueueSummary {
  let queued = 0;
  let printing = 0;
  let failed = 0;
  let nextRetryMs = 0;

  for (const job of queue) {
    if (job.state === "queued") queued += 1;
    else if (job.state === "printing") printing += 1;
    else if (job.state === "failed") failed += 1;

    if (job.state === "queued" || job.state === "failed") {
      const wait = Math.max(0, job.nextAttemptAt - now);
      nextRetryMs = nextRetryMs === 0 ? wait : Math.min(nextRetryMs, wait);
    }
  }

  return { queued, printing, failed, nextRetryMs, pending: queued + printing + failed > 0 };
}

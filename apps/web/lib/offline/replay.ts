"use client";

import {
  markConflict,
  markFailed,
  markSending,
  markSynced,
  outboxSummary,
  readyOps,
  type OfflineOp,
} from "@/lib/offline/op";
import { classifyFailure } from "@/lib/offline/conflict";
import { readOps, writeOps, readQueue, deleteQueuedOrder } from "@/lib/offline/store";
import { migrateLegacyQueue, mergedOutbox, leftoverLegacyQueue } from "@/lib/offline/legacy-queue";

/**
 * Phase 56 — net wapas aane par outbox ka replay.
 *
 * Tarteeb (`readyOps`) dependency dekhti hai: order pehle, us par payment baad mein.
 * Har op ka jawab `classifyFailure` se teen hisson mein banta hai:
 *   retry    → backoff ke sath dobara
 *   conflict → user ke faisle ka intezar (UI /pos/offline)
 *   fatal    → ruk jao; login khatam ho to sab kuch rok do
 */

export type ReplayOutcome = {
  attempted: number;
  synced: number;
  failed: number;
  conflicts: number;
  authExpired: boolean;
};

type SendResult = { status: number; body: unknown };

function urlFor(op: OfflineOp): { url: string; body: Record<string, unknown> } | null {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(op.payload) as Record<string, unknown>;
  } catch {
    return null;
  }

  switch (op.kind) {
    case "order.create":
      return { url: "/api/pos/orders", body: payload };
    case "payment.record":
      return { url: "/api/pos/payments", body: payload };
    case "shift.open":
    case "shift.close":
      return { url: "/api/pos/shifts", body: { ...payload, action: op.kind === "shift.open" ? "open" : "close" } };
    case "line.void": {
      const draftId = typeof payload.draftId === "string" ? payload.draftId : "";
      if (!draftId) return null;
      return { url: `/api/pos/drafts/${draftId}/actions`, body: payload };
    }
    default:
      return null;
  }
}

async function send(op: OfflineOp): Promise<SendResult | null> {
  const target = urlFor(op);
  if (!target) return null;

  try {
    const response = await fetch(target.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(target.body),
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

/**
 * Outbox ko ek dafa chalata hai. UI isay online hone par, timer par, ya
 * user ke "ab bhejo" button par bulata hai.
 */
export async function replayOutbox(now = Date.now()): Promise<ReplayOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { attempted: 0, synced: 0, failed: 0, conflicts: 0, authExpired: false };
  }

  // Phase 58 — purana order queue agar bacha hua hai to outbox mein mila dein.
  // Ek hi queue rehne se double order aur do ginti ka masla khatam.
  const legacy = await readQueue();
  if (legacy.length > 0) {
    const before = await readOps();
    const migration = migrateLegacyQueue(legacy, before, now);
    if (migration.ops.length > 0) await writeOps(mergedOutbox(before, migration));
    for (const order of legacy) {
      const keep = leftoverLegacyQueue(legacy, migration).some((row) => row.clientOrderId === order.clientOrderId);
      if (!keep) await deleteQueuedOrder(order.clientOrderId);
    }
  }

  let ops = await readOps();
  let outcome: ReplayOutcome = { attempted: 0, synced: 0, failed: 0, conflicts: 0, authExpired: false };

  const ready = readyOps(ops, now);
  for (const candidate of ready) {
    ops = markSending(ops, candidate.id);
    await writeOps([...ops]);

    const result = await send(candidate);
    outcome.attempted += 1;

    if (!result) {
      ops = markFailed(ops, candidate.id, "bad_payload", Date.now());
      outcome.failed += 1;
      await writeOps([...ops]);
      continue;
    }

    const failure = classifyFailure(result.status, result.body);
    const serverAccepted = result.status >= 200 && result.status < 300;

    if (serverAccepted) {
      ops = markSynced(ops, candidate.id);
      outcome.synced += 1;
    } else if (failure.kind === "retry") {
      ops = markFailed(ops, candidate.id, failure.code, Date.now());
      outcome.failed += 1;
    } else if (failure.kind === "conflict") {
      ops = markConflict(
        ops,
        candidate.id,
        {
          serverVersion: failure.serverVersion ?? 0,
          localVersion: 0,
          code: failure.code,
        },
        failure.code,
      );
      outcome.conflicts += 1;
    } else {
      ops = markFailed(ops, candidate.id, failure.code, Date.now());
      if (failure.code === "session_expired") {
        outcome.authExpired = true;
        await writeOps([...ops]);
        break;
      }
    }

    await writeOps([...ops]);
  }

  return outcome;
}

export async function outboxState(now = Date.now()) {
  const ops = await readOps();
  return { ops, summary: outboxSummary(ops, now) };
}

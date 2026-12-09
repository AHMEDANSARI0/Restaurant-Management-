/**
 * Phase 56 — offline outbox (op-based).
 *
 * Phase 32 mein sirf "naya order bhejo" ka queue tha. Poora offline din is se
 * zyada hai: order banao, us par payment lo, line void karo, shift kholo/band karo.
 * Har kaam ek **op** hai, aur ops ke darmiyan tarteeb hai:
 *
 *   order.create  →  payment.record / line.void   (order pehle, phir us par kaam)
 *
 * Is liye replay planner `readyOps()` dependency dekhta hai: order synced hone se
 * pehle us par payment nahi jati — warna server ke paas wo order hi nahi hota.
 *
 * Sab kuch pure hai (koi I/O nahi) taake offline ka poora faisla test ho sake.
 */

export type OfflineOpKind =
  | "order.create"
  | "payment.record"
  | "line.void"
  | "shift.open"
  | "shift.close";

export type OfflineOpState = "queued" | "sending" | "synced" | "failed" | "conflict";

export type OfflineConflict = {
  serverVersion: number;
  localVersion: number;
  code: string;
};

export type OfflineOp = {
  id: string;
  kind: OfflineOpKind;
  deviceId: string;
  /**
   * Kis order ka kaam hai (clientOrderId). `order.create` khud apna key rakhta hai,
   * baqi ops usi key par depend karte hain.
   */
  orderKey: string | null;
  /** JSON string — wahi payload jo online bheja jata. */
  payload: string;
  state: OfflineOpState;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  lastError: string | null;
  conflict: OfflineConflict | null;
};

export const MAX_OP_ATTEMPTS = 6;
const BASE_BACKOFF_MS = 1_500;
const MAX_BACKOFF_MS = 2 * 60_000;

export function opBackoffMs(attempts: number): number {
  const exponential = BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1);
  return Math.min(exponential, MAX_BACKOFF_MS);
}

export function createOp(input: {
  id: string;
  kind: OfflineOpKind;
  deviceId: string;
  orderKey?: string | null;
  payload: string;
  now: number;
}): OfflineOp {
  return {
    id: input.id,
    kind: input.kind,
    deviceId: input.deviceId,
    orderKey: input.orderKey ?? null,
    payload: input.payload,
    state: "queued",
    attempts: 0,
    nextAttemptAt: input.now,
    createdAt: input.now,
    lastError: null,
    conflict: null,
  };
}

export function enqueueOp(ops: readonly OfflineOp[], op: OfflineOp): OfflineOp[] {
  if (ops.some((existing) => existing.id === op.id)) return [...ops];
  return [...ops, op];
}

/** Order pehle, us par kaam baad mein (sirf isi order key ke andar). */
export function dependencyOrder(ops: readonly OfflineOp[]): OfflineOp[] {
  const weight: Record<OfflineOpKind, number> = {
    "order.create": 0,
    "payment.record": 1,
    "line.void": 1,
    "shift.open": 2,
    "shift.close": 3,
  };
  return [...ops].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return weight[a.kind] - weight[b.kind];
  });
}

/**
 * Jo op abhi bhejna chahiye: due hai, aur uska dependency poora ho chuka hai.
 * Dependency "poora" = is order ka create op mojood nahi, ya synced hai.
 */
export function readyOps(ops: readonly OfflineOp[], now: number): OfflineOp[] {
  const createdSynced = new Set<string>();

  for (const op of ops) {
    if (op.kind === "order.create" && op.state === "synced" && op.orderKey) {
      createdSynced.add(op.orderKey);
    }
  }

  return dependencyOrder(ops).filter((op) => {
    if (op.state !== "queued" && op.state !== "failed") return false;
    if (op.nextAttemptAt > now) return false;
    if (op.kind !== "order.create" && op.orderKey) {
      const hasCreate = ops.some(
        (other) => other.kind === "order.create" && other.orderKey === op.orderKey,
      );
      if (hasCreate && !createdSynced.has(op.orderKey)) return false;
    }
    return true;
  });
}

/** Kaun sa op is op ko rok raha hai (agar koi). */
export function blockedBy(ops: readonly OfflineOp[], op: OfflineOp): OfflineOp | null {
  if (op.kind === "order.create" || !op.orderKey) return null;
  const create = ops.find((other) => other.kind === "order.create" && other.orderKey === op.orderKey);
  if (!create) return null;
  return create.state === "synced" ? null : create;
}

export function markSending(ops: readonly OfflineOp[], id: string): OfflineOp[] {
  return ops.map((op) => (op.id === id ? { ...op, state: "sending" as const } : op));
}

export function markSynced(ops: readonly OfflineOp[], id: string): OfflineOp[] {
  return ops.map((op) =>
    op.id === id ? { ...op, state: "synced" as const, lastError: null, conflict: null } : op,
  );
}

export function markFailed(
  ops: readonly OfflineOp[],
  id: string,
  error: string,
  now: number,
): OfflineOp[] {
  return ops.map((op) => {
    if (op.id !== id) return op;
    const attempts = op.attempts + 1;
    return {
      ...op,
      attempts,
      state: attempts >= MAX_OP_ATTEMPTS ? ("failed" as const) : ("queued" as const),
      nextAttemptAt: now + opBackoffMs(attempts),
      lastError: error,
    };
  });
}

export function markConflict(
  ops: readonly OfflineOp[],
  id: string,
  conflict: OfflineConflict,
  error = "conflict",
): OfflineOp[] {
  return ops.map((op) =>
    op.id === id ? { ...op, state: "conflict" as const, conflict, lastError: error } : op,
  );
}

/**
 * Conflict ka faisla. `keep_local` = mera wala rakho (server par overwrite),
 * `keep_server` = server wala rakho (mera op chhod do), `requeue` = dobara try.
 */
export function resolveConflictOp(
  ops: readonly OfflineOp[],
  id: string,
  choice: "keep_local" | "keep_server" | "requeue",
  now: number,
): OfflineOp[] {
  return ops.map((op) => {
    if (op.id !== id) return op;
    if (choice === "keep_server") {
      return { ...op, state: "synced" as const, conflict: null, lastError: "discarded_by_user" };
    }
    if (choice === "keep_local") {
      return { ...op, state: "queued" as const, conflict: null, nextAttemptAt: now, attempts: 0 };
    }
    return { ...op, state: "queued" as const, conflict: null, nextAttemptAt: now };
  });
}

/** Synced ops ko store se hata dete hain (store chhota rehta hai). */
export function pruneSynced(ops: readonly OfflineOp[], now: number, keepMs = 60 * 60_000): OfflineOp[] {
  return ops.filter((op) => !(op.state === "synced" && op.createdAt + keepMs < now));
}

export type OutboxSummary = {
  queued: number;
  sending: number;
  failed: number;
  conflicts: number;
  synced: number;
  /** Sab se pehle retry ka intezar (ms), 0 = abhi. */
  nextRetryMs: number;
  /** Kya kuch bhejne ko baqi hai? */
  pending: boolean;
};

export function outboxSummary(ops: readonly OfflineOp[], now: number): OutboxSummary {
  const counts = { queued: 0, sending: 0, failed: 0, conflicts: 0, synced: 0 };
  let nextRetryMs = 0;

  for (const op of ops) {
    if (op.state === "queued") counts.queued += 1;
    else if (op.state === "sending") counts.sending += 1;
    else if (op.state === "failed") counts.failed += 1;
    else if (op.state === "conflict") counts.conflicts += 1;
    else counts.synced += 1;

    if (op.state === "queued" || op.state === "failed") {
      const wait = Math.max(0, op.nextAttemptAt - now);
      nextRetryMs = nextRetryMs === 0 ? wait : Math.min(nextRetryMs, wait);
    }
  }

  return {
    ...counts,
    nextRetryMs,
    pending: counts.queued + counts.sending + counts.failed + counts.conflicts > 0,
  };
}

/** Bhejne layaq (dependencies ke sath) — UI "3 bhejne baqi" dikhata hai. */
export function readyCount(ops: readonly OfflineOp[], now: number): number {
  return readyOps(ops, now).length;
}

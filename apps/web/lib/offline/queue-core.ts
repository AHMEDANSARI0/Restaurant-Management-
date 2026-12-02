export type QueuedOrderStatus = "pending" | "sending" | "failed" | "synced";

export type QueuedOrder = {
  clientOrderId: string;
  idempotencyKey: string;
  payload: string;
  status: QueuedOrderStatus;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  lastError: string | null;
};

export const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export function backoffMs(attempts: number): number {
  const exponential = BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1);
  return Math.min(exponential, MAX_BACKOFF_MS);
}

export function createQueuedOrder(input: {
  clientOrderId: string;
  idempotencyKey: string;
  payload: string;
  now: number;
}): QueuedOrder {
  return {
    clientOrderId: input.clientOrderId,
    idempotencyKey: input.idempotencyKey,
    payload: input.payload,
    status: "pending",
    attempts: 0,
    nextAttemptAt: input.now,
    createdAt: input.now,
    lastError: null,
  };
}

export function enqueue(queue: readonly QueuedOrder[], order: QueuedOrder): QueuedOrder[] {
  if (queue.some((q) => q.clientOrderId === order.clientOrderId)) return [...queue];
  return [...queue, order];
}

export function dueOrders(queue: readonly QueuedOrder[], now: number): QueuedOrder[] {
  return queue
    .filter((q) => (q.status === "pending" || q.status === "failed") && q.nextAttemptAt <= now)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function markSending(queue: readonly QueuedOrder[], clientOrderId: string): QueuedOrder[] {
  return queue.map((q) =>
    q.clientOrderId === clientOrderId ? { ...q, status: "sending" as const } : q,
  );
}

export function markSynced(queue: readonly QueuedOrder[], clientOrderId: string): QueuedOrder[] {
  return queue.filter((q) => q.clientOrderId !== clientOrderId);
}

export function markFailed(
  queue: readonly QueuedOrder[],
  clientOrderId: string,
  error: string,
  now: number,
): QueuedOrder[] {
  return queue.map((q) => {
    if (q.clientOrderId !== clientOrderId) return q;
    const attempts = q.attempts + 1;
    return {
      ...q,
      status: attempts >= MAX_ATTEMPTS ? ("failed" as const) : ("pending" as const),
      attempts,
      nextAttemptAt: now + backoffMs(attempts),
      lastError: error,
    };
  });
}

export function resetStuck(queue: readonly QueuedOrder[], now: number): QueuedOrder[] {
  return queue.map((q) =>
    q.status === "sending" && q.nextAttemptAt <= now ? { ...q, status: "pending" as const } : q,
  );
}

export function pendingCount(queue: readonly QueuedOrder[]): number {
  return queue.filter((q) => q.status !== "synced").length;
}

export function permanentlyFailed(queue: readonly QueuedOrder[]): QueuedOrder[] {
  return queue.filter((q) => q.status === "failed" && q.attempts >= MAX_ATTEMPTS);
}

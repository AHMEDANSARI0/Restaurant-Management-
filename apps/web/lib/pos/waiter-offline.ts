import { dueOrders, permanentlyFailed, pendingCount, type QueuedOrder } from "@/lib/offline/queue-core";

/**
 * Phase 32 — waiter ka offline queue.
 *
 * Phone ki network chali jaye to order zaya nahi hota: IndexedDB mein rehta hai
 * (`lib/offline/store.ts`) aur net wapas aane par khud chala jata hai.
 * Yahan sirf wo chhota hisaab hai jo screen par dikhta hai.
 */

export type QueueSummary = {
  /** Kitne order bhejne baqi hain. */
  pending: number;
  /** Kitne abhi bhejne ke mustahiq hain (backoff guzar gaya). */
  ready: number;
  /** Kitne bar bar fail hue — inhein insaan dekhe. */
  failed: number;
  /** Agla order kab jayega (ms, 0 = foran). */
  nextRetryMs: number;
};

export function waiterQueueSummary(queue: readonly QueuedOrder[], now: number): QueueSummary {
  const ready = dueOrders(queue, now);
  const failed = permanentlyFailed(queue);

  const nextRetryMs =
    ready.length > 0
      ? 0
      : queue
          .filter((order) => order.status === "pending" || order.status === "failed")
          .reduce<number>((soonest, order) => {
            const wait = Math.max(0, order.nextAttemptAt - now);
            return soonest === 0 ? wait : Math.min(soonest, wait);
          }, 0);

  return {
    pending: pendingCount(queue),
    ready: ready.length,
    failed: failed.length,
    nextRetryMs,
  };
}

/**
 * Screen par badge — text nahi, sirf qism aur ginti (text `tr()` se aata hai,
 * taake Urdu/English dono chalein).
 */
export function queueBadge(summary: QueueSummary): { kind: "pending" | "failed"; count: number } | null {
  if (summary.failed > 0) return { kind: "failed", count: summary.failed };
  if (summary.pending === 0) return null;
  return { kind: "pending", count: summary.pending };
}

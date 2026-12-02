import { describe, it, expect } from "vitest";
import {
  MAX_ATTEMPTS,
  backoffMs,
  createQueuedOrder,
  dueOrders,
  enqueue,
  markFailed,
  markSending,
  markSynced,
  pendingCount,
  permanentlyFailed,
  resetStuck,
  type QueuedOrder,
} from "../../apps/web/lib/offline/queue-core";

function order(id: string, now = 1_000): QueuedOrder {
  return createQueuedOrder({ clientOrderId: id, idempotencyKey: `key-${id}`, payload: "{}", now });
}

describe("offline queue — enqueue", () => {
  it("keeps insertion order and never duplicates a client order id", () => {
    let queue: QueuedOrder[] = [];
    queue = enqueue(queue, order("a"));
    queue = enqueue(queue, order("b"));
    queue = enqueue(queue, order("a"));

    expect(queue.map((q) => q.clientOrderId)).toEqual(["a", "b"]);
  });

  it("starts with zero attempts and is immediately due", () => {
    const row = order("a", 500);
    expect(row.attempts).toBe(0);
    expect(row.status).toBe("pending");
    expect(row.nextAttemptAt).toBe(500);
  });
});

describe("offline queue — retry policy", () => {
  it("backs off exponentially and caps the delay", () => {
    expect(backoffMs(1)).toBe(2_000);
    expect(backoffMs(2)).toBe(4_000);
    expect(backoffMs(3)).toBe(8_000);
    expect(backoffMs(20)).toBe(300_000);
  });

  it("returns orders to pending with a later retry time", () => {
    const failed = markFailed([order("a")], "a", "network", 10_000);
    const row = failed[0]!;

    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(1);
    expect(row.nextAttemptAt).toBe(12_000);
    expect(row.lastError).toBe("network");
    expect(dueOrders(failed, 11_000)).toHaveLength(0);
    expect(dueOrders(failed, 12_000)).toHaveLength(1);
  });

  it("stops retrying after the attempt ceiling", () => {
    let queue: QueuedOrder[] = [order("a")];
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      queue = markFailed(queue, "a", "boom", 1_000 + i);
    }

    expect(queue[0]?.attempts).toBe(MAX_ATTEMPTS);
    expect(queue[0]?.status).toBe("failed");
    expect(permanentlyFailed(queue)).toHaveLength(1);
  });

  it("recovers orders stuck in sending after a crash", () => {
    const sending = markSending([order("a", 0)], "a");
    expect(sending[0]?.status).toBe("sending");

    const recovered = resetStuck(sending, 5_000);
    expect(recovered[0]?.status).toBe("pending");
  });
});

describe("offline queue — lifecycle", () => {
  it("removes synced orders and reports the live count", () => {
    let queue: QueuedOrder[] = [order("a"), order("b")];
    expect(pendingCount(queue)).toBe(2);

    queue = markSynced(queue, "a");
    expect(queue.map((q) => q.clientOrderId)).toEqual(["b"]);
    expect(pendingCount(queue)).toBe(1);
  });

  it("sends the oldest due order first", () => {
    const queue = [
      createQueuedOrder({ clientOrderId: "b", idempotencyKey: "k-b", payload: "{}", now: 200 }),
      createQueuedOrder({ clientOrderId: "a", idempotencyKey: "k-a", payload: "{}", now: 100 }),
    ];

    expect(dueOrders(queue, 300).map((q) => q.clientOrderId)).toEqual(["a", "b"]);
  });

  it("preserves the original payload for an exact replay", () => {
    const payload = JSON.stringify({ clientOrderId: "a", lines: [1, 2, 3] });
    const row = createQueuedOrder({ clientOrderId: "a", idempotencyKey: "k", payload, now: 0 });
    expect(JSON.parse(row.payload)).toEqual(JSON.parse(payload));
  });
});

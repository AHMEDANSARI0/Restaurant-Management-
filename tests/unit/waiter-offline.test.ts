import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createQueuedOrder, type QueuedOrder } from "../../apps/web/lib/offline/queue-core";
import { queueBadge, waiterQueueSummary } from "../../apps/web/lib/pos/waiter-offline";

/**
 * Phase 32 — waiter ka offline queue.
 *
 * Phone ki network jaye to order zaya nahi hota. Screen par sirf itna dikhna
 * chahiye: kitne baqi hain, kitne fail hue, aur "Sync now" ka button.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function queued(overrides: Partial<QueuedOrder>): QueuedOrder {
  return {
    ...createQueuedOrder({
      clientOrderId: "c1",
      idempotencyKey: "t:c1",
      payload: "{}",
      now: 1000,
    }),
    ...overrides,
  };
}

describe("queue ka hisaab", () => {
  it("khali queue — kuch nahi", () => {
    expect(waiterQueueSummary([], 2000)).toEqual({ pending: 0, ready: 0, failed: 0, nextRetryMs: 0 });
    expect(queueBadge(waiterQueueSummary([], 2000))).toBeNull();
  });

  it("bhejne ke mustahiq order gine jate hain", () => {
    const queue = [queued({ clientOrderId: "a", nextAttemptAt: 1500 })];
    const summary = waiterQueueSummary(queue, 2000);
    expect(summary.pending).toBe(1);
    expect(summary.ready).toBe(1);
    expect(summary.nextRetryMs).toBe(0);
  });

  it("backoff ke andar wala order ready nahi, magar pending hai", () => {
    const queue = [queued({ clientOrderId: "a", attempts: 2, nextAttemptAt: 9000 })];
    const summary = waiterQueueSummary(queue, 2000);
    expect(summary.pending).toBe(1);
    expect(summary.ready).toBe(0);
    expect(summary.nextRetryMs).toBe(7000);
  });

  it("bar bar fail hone wale alag gine jate hain", () => {
    const queue = [queued({ clientOrderId: "a", status: "failed", attempts: 8, nextAttemptAt: 500 })];
    const summary = waiterQueueSummary(queue, 2000);
    expect(summary.failed).toBe(1);
    expect(queueBadge(summary)).toEqual({ kind: "failed", count: 1 });
  });

  it("badge text nahi deta — sirf qism aur ginti (tr() se text aata hai)", () => {
    const queue = [queued({ clientOrderId: "a", nextAttemptAt: 5000 })];
    expect(queueBadge(waiterQueueSummary(queue, 2000))).toEqual({ kind: "pending", count: 1 });
  });
});

describe("screen aur store", () => {
  const board = read("apps/web/components/pos/waiter-board.tsx");

  it("waiter screen queue likhta aur bhejta hai", () => {
    expect(board).toContain("writeQueuedOrder");
    expect(board).toContain("readQueue");
    expect(board).toContain("deleteQueuedOrder");
    expect(board).toContain("dueOrders");
  });

  it("offline hone par order queue mein jata hai, cart khali hota hai", () => {
    expect(board).toContain("if (!online)");
    expect(board).toContain("createQueuedOrder");
    expect(board).toContain("Offline — order will be sent when the network is back");
  });

  it("net wapas aane par khud sync hota hai", () => {
    expect(board).toContain('addEventListener("online"');
    expect(board).toContain("Sync now");
    expect(board).toContain("waiterQueueSummary");
  });

  it("queue IndexedDB wali hi store use karta hai (POS jaisi)", () => {
    const store = read("apps/web/lib/offline/store.ts");
    expect(store).toContain("readQueue");
    expect(store).toContain("writeQueuedOrder");
  });
});

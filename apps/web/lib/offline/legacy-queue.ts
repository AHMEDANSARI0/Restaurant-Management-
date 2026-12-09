/**
 * Phase 58 — purana order queue + naya outbox = ek.
 *
 * Phase 32 mein POS ka apna chhota queue tha (`lib/offline/queue-core.ts`):
 * sirf "naya order bhejo". Phase 56 mein uske sath **outbox** aa gaya jo payment,
 * line-void aur shift bhi uthata hai. Dono saath chalte rehne ka matlab tha:
 *   - order do jagah queue ho sakta tha (double order ka khatra),
 *   - banner do jagah se ginti karta tha,
 *   - retry ki do policies (2s/5m aur 1.5s/2m) alag alag.
 *
 * Ab ek hi sach: purane queue ki har entry **op** mein badal di jati hai
 * (`order.create`), jo pehle se outbox mein ho use chhor diya jata hai, aur
 * purana queue khali kar diya jata hai. Idempotency key wahi rehti hai, is liye
 * agar wo order pehle hi server par ja chuka ho to server use dobara nahi banata.
 */

import { createOp, type OfflineOp } from "@/lib/offline/op";
import type { QueuedOrder } from "@/lib/offline/queue-core";

export type LegacyMigration = {
  /** Jo ops outbox mein ja rahe hain (naye). */
  ops: OfflineOp[];
  /** Purane queue ki woh entries jo outbox mein pehle se hain (skip). */
  duplicates: string[];
  /** Purane queue ki woh entries jo bhejne ke qabil nahi (payload toota). */
  broken: string[];
  /** Purane queue ki woh entries jo already synced thi (bas saaf karni hain). */
  alreadySynced: string[];
};

/**
 * Purana queue -> outbox.
 * `now` inject hota hai taake test time par depend na kare.
 */
export function migrateLegacyQueue(
  legacy: readonly QueuedOrder[],
  existingOps: readonly OfflineOp[],
  now: number,
): LegacyMigration {
  const seenKeys = new Set(existingOps.map((op) => op.orderKey ?? op.id));
  const ops: OfflineOp[] = [];
  const duplicates: string[] = [];
  const broken: string[] = [];
  const alreadySynced: string[] = [];

  for (const order of legacy) {
    if (order.status === "synced") {
      alreadySynced.push(order.clientOrderId);
      continue;
    }

    if (seenKeys.has(order.clientOrderId)) {
      duplicates.push(order.clientOrderId);
      continue;
    }

    // Payload JSON hona chahiye — warna outbox mein phenkna bekaar hai.
    try {
      const parsed = JSON.parse(order.payload) as unknown;
      if (!parsed || typeof parsed !== "object") {
        broken.push(order.clientOrderId);
        continue;
      }
    } catch {
      broken.push(order.clientOrderId);
      continue;
    }

    const attempts = Math.min(order.attempts, 5);
    const op = createOp({
      id: `legacy-${order.clientOrderId}`,
      kind: "order.create",
      deviceId: "legacy",
      orderKey: order.clientOrderId,
      payload: order.payload,
      now: order.createdAt || now,
    });

    // Purane queue ki backoff/koshish wapas le aate hain — warna jo 3 dafa fail
    // hua wo dobara shuru se turant try hoga (aur phir fail hoga).
    ops.push({
      ...op,
      attempts,
      nextAttemptAt: Math.max(order.nextAttemptAt, now),
      lastError: order.lastError,
      state: order.status === "failed" ? "failed" : "queued",
    });

    seenKeys.add(order.clientOrderId);
  }

  return { ops, duplicates, broken, alreadySynced };
}

/** Merge ke baad outbox (purane pehle, naye baad mein — tarteeb barqarar). */
export function mergedOutbox(existingOps: readonly OfflineOp[], migration: LegacyMigration): OfflineOp[] {
  return [...existingOps, ...migration.ops].sort((a, b) => a.createdAt - b.createdAt);
}

/** Purana queue saaf karne ke baad kya bachta hai (broken entries user ko dikhein). */
export function leftoverLegacyQueue(
  legacy: readonly QueuedOrder[],
  migration: LegacyMigration,
): QueuedOrder[] {
  const keep = new Set(migration.broken);
  return legacy.filter((order) => keep.has(order.clientOrderId));
}

/** Banner ka ek line ka khulasa. */
export function legacySummary(migration: LegacyMigration): {
  migrated: number;
  duplicates: number;
  broken: number;
  cleared: number;
} {
  return {
    migrated: migration.ops.length,
    duplicates: migration.duplicates.length,
    broken: migration.broken.length,
    cleared: migration.duplicates.length + migration.alreadySynced.length + migration.ops.length,
  };
}

import { describe, expect, it } from "vitest";
import {
  blockedBy,
  createOp,
  enqueueOp,
  markConflict,
  markFailed,
  markSynced,
  outboxSummary,
  pruneSynced,
  readyOps,
  resolveConflictOp,
  type OfflineOp,
} from "../../apps/web/lib/offline/op";
import { choiceAction, choicesFor, classifyFailure } from "../../apps/web/lib/offline/conflict";
import {
  canClaim,
  claimLock,
  claimVerdict,
  heartbeat,
  isExpired,
  needsHeartbeat,
  remainingMs,
  takeoverReason,
  LEASE_MS,
} from "../../apps/web/lib/offline/device-lock";
import {
  createPrintJob,
  duePrints,
  enqueuePrint,
  markPrintDone,
  markPrintFailed,
  printQueueSummary,
} from "../../apps/web/lib/print/queue-core";
import { activeLineCount, mirrorKey, restoreVerdict, shouldSaveMirror, type MirrorSnapshot } from "../../apps/web/lib/offline/draft-mirror";
import { nextUpdateState, promptDecision, safeToReload } from "../../apps/web/lib/offline/sw-update";
import { currentRoundLines, groupByRound, roundCount, roundOf, roundLabel } from "../../apps/web/lib/kds/rounds";
import { roundsByDraftLine } from "../../apps/web/lib/pos/round-sync";

/**
 * Phase 56 — offline din ka pehra.
 *
 * Yahan wo saare faisle test hote hain jo bijli jane par lene padte hain:
 * tarteeb (order pehle, payment baad), conflict, device lease, print retry,
 * cart mirror aur service worker update.
 */

const order = (id: string, now: number, key = id): OfflineOp =>
  createOp({ id, kind: "order.create", deviceId: "dev-1", orderKey: key, payload: "{}", now });

const payment = (id: string, now: number, key: string): OfflineOp =>
  createOp({ id, kind: "payment.record", deviceId: "dev-1", orderKey: key, payload: "{}", now });

describe("offline outbox — tarteeb", () => {
  it("payment order ke synced hone se pehle nahi jati", () => {
    const ops = [payment("p1", 1, "o1"), order("o1", 2)];
    const ready = readyOps(ops, 1_000);
    expect(ready.map((op) => op.id)).toEqual(["o1"]);
  });

  it("order synced hone ke baad payment ready ho jati hai", () => {
    let ops = [order("o1", 2), payment("p1", 1, "o1")];
    ops = markSynced(ops, "o1");
    expect(readyOps(ops, 1_000).map((op) => op.id)).toEqual(["p1"]);
  });

  it("order ka create hi na ho to payment alag se chali jati hai (online order)", () => {
    const ops = [payment("p1", 1, "server-order")];
    expect(readyOps(ops, 1_000).map((op) => op.id)).toEqual(["p1"]);
  });

  it("backoff ke baad hi dobara koshish hoti hai", () => {
    let ops = [order("o1", 1)];
    ops = markFailed(ops, "o1", "network", 1_000);
    expect(readyOps(ops, 1_500)).toEqual([]);
    expect(readyOps(ops, 3_000).map((op) => op.id)).toEqual(["o1"]);
  });

  it("chhe koshishon ke baad failed reh jati hai (chup chaap gum nahi hoti)", () => {
    let ops = [order("o1", 1)];
    let now = 0;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      now += 10 * 60_000;
      ops = markFailed(ops, "o1", "network", now);
    }
    expect(ops[0].state).toBe("failed");
    expect(ops[0].attempts).toBe(6);
    expect(outboxSummary(ops, now).failed).toBe(1);
    expect(outboxSummary(ops, now).pending).toBe(true);
  });

  it("blockedBy batata hai kaun rok raha hai", () => {
    const ops = [order("o1", 2, "key-1"), payment("p1", 1, "key-1")];
    expect(blockedBy(ops, ops[1])?.id).toBe("o1");
    expect(blockedBy(markSynced(ops, "o1"), ops[1])).toBeNull();
  });

  it("wahi op dobara enqueue nahi hota", () => {
    const op = order("o1", 1);
    expect(enqueueOp(enqueueOp([], op), op)).toHaveLength(1);
  });

  it("synced ops prune hote hain", () => {
    const ops = markSynced([order("o1", 1)], "o1");
    expect(pruneSynced(ops, 5_000, 10_000)).toHaveLength(1);
    expect(pruneSynced(ops, 20_000, 10_000)).toHaveLength(0);
  });
});

describe("conflict ka faisla", () => {
  it("409 conflict, 5xx retry, 400 fatal", () => {
    expect(classifyFailure(409, { serverVersion: 7 }).kind).toBe("conflict");
    expect(classifyFailure(409, { serverVersion: 7 }).serverVersion).toBe(7);
    expect(classifyFailure(503, null).kind).toBe("retry");
    expect(classifyFailure(0, null).kind).toBe("retry");
    expect(classifyFailure(400, { error: "validation_failed" }).kind).toBe("fatal");
    expect(classifyFailure(401, null).code).toBe("session_expired");
  });

  it("payment ke liye default choice 'dobara bhejo' hai (paisa zaya nahi hota)", () => {
    expect(choicesFor("payment.record")[0]).toBe("requeue");
  });

  it("choice ka matlab saaf hai", () => {
    expect(choiceAction("keep_local")).toEqual({ overwrite: true, discard: false, retry: true });
    expect(choiceAction("keep_server")).toEqual({ overwrite: false, discard: true, retry: false });
  });

  it("conflict mark hone par op ruk jati hai, user ke faisle par chalti hai", () => {
    let ops = markConflict([payment("p1", 1, "o1")], "p1", { serverVersion: 3, localVersion: 1, code: "draft_changed" });
    expect(outboxSummary(ops, 2_000).conflicts).toBe(1);
    expect(readyOps(ops, 2_000)).toEqual([]);
    ops = resolveConflictOp(ops, "p1", "requeue", 5_000);
    expect(readyOps(ops, 5_000).map((op) => op.id)).toEqual(["p1"]);
  });
});

describe("device lock (offline multi-device)", () => {
  it("lease 90 second ki hoti hai aur heartbeat se barhti hai", () => {
    const lock = claimLock({ draftId: "d1", deviceId: "dev-1", holderName: "Ali", now: 0 });
    expect(lock.expiresAt).toBe(LEASE_MS);
    expect(isExpired(lock, LEASE_MS - 1)).toBe(false);
    expect(isExpired(lock, LEASE_MS)).toBe(true);
    const renewed = heartbeat(lock, 60_000);
    expect(remainingMs(renewed, 60_000)).toBe(LEASE_MS);
  });

  it("doosre device ki zinda lease nahi li ja sakti", () => {
    const lock = claimLock({ draftId: "d1", deviceId: "dev-1", holderName: "Ali", now: 0 });
    expect(claimVerdict(lock, "dev-2", 1_000)).toBe("other_online");
    expect(canClaim(lock, "dev-2", 1_000)).toBe(false);
  });

  it("purani (expired) lease le sakte hain — wajah bhi batati hai", () => {
    const lock = claimLock({ draftId: "d1", deviceId: "dev-1", holderName: "Ali", now: 0 });
    expect(claimVerdict(lock, "dev-2", LEASE_MS + 1)).toBe("other_stale");
    expect(canClaim(lock, "dev-2", LEASE_MS + 1)).toBe(true);
    expect(takeoverReason(lock, "dev-2", LEASE_MS + 1)).toBe("stale_lease:Ali");
  });

  it("apni lease 'mine' hoti hai aur heartbeat maangti hai", () => {
    const lock = claimLock({ draftId: "d1", deviceId: "dev-1", holderName: "Ali", now: 0 });
    expect(claimVerdict(lock, "dev-1", 1_000)).toBe("mine");
    expect(needsHeartbeat(lock, 29_000)).toBe(false);
    expect(needsHeartbeat(lock, 31_000)).toBe(true);
  });
});

describe("print queue", () => {
  it("ek ref dobara queue nahi hota (duplicate bill nahi)", () => {
    const job = createPrintJob({ id: "j1", kind: "bill", ref: "bill:o1", payload: "{}", now: 0 });
    const again = createPrintJob({ id: "j2", kind: "bill", ref: "bill:o1", payload: "{}", now: 10 });
    expect(enqueuePrint(enqueuePrint([], job), again)).toHaveLength(1);
  });

  it("backoff ke baad dobara try hota hai", () => {
    let queue = markPrintFailed([createPrintJob({ id: "j1", kind: "bill", ref: "bill:o1", payload: "{}", now: 0 })], "j1", "offline", 0);
    expect(duePrints(queue, 1_000)).toHaveLength(0);
    expect(duePrints(queue, 4_000)).toHaveLength(1);
    queue = markPrintDone(queue, "j1");
    expect(queue).toHaveLength(0);
  });

  it("5 fail ke baad job 'failed' reh jati hai aur summary batati hai", () => {
    let queue = [createPrintJob({ id: "j1", kind: "bill", ref: "bill:o1", payload: "{}", now: 0 })];
    let now = 0;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      now += 120_000;
      queue = markPrintFailed(queue, "j1", "printer_off", now);
    }
    expect(queue[0].state).toBe("failed");
    const summary = printQueueSummary(queue, now);
    expect(summary.failed).toBe(1);
    expect(summary.pending).toBe(true);
  });
});

describe("cart mirror", () => {
  const line = {
    id: "l1",
    itemId: "i1",
    name: "Biryani",
    unitPriceMinor: 45000,
    quantityMilli: 1000,
    modifiers: [],
    lineDiscountMinor: 0,
    status: "active" as const,
  };

  const snapshot = (overrides: Partial<MirrorSnapshot> = {}): MirrorSnapshot => ({
    tenantId: "t1",
    deviceId: "dev-1",
    draftId: "d1",
    orderType: "dine_in",
    tableLabel: "T3",
    lines: [line],
    rowVersion: 1,
    savedAt: 0,
    ...overrides,
  });

  it("apne device ka taaza cart wapas aata hai", () => {
    const verdict = restoreVerdict(snapshot(), { deviceId: "dev-1", now: 10_000 });
    expect(verdict.restore).toBe(true);
    expect(verdict.lines).toHaveLength(1);
  });

  it("doosre device ka cart wapas nahi aata", () => {
    expect(restoreVerdict(snapshot(), { deviceId: "dev-2", now: 10_000 }).reason).toBe("other_device");
  });

  it("ek din se purana cart wapas nahi aata", () => {
    expect(restoreVerdict(snapshot(), { deviceId: "dev-1", now: 25 * 60 * 60_000 }).reason).toBe("stale");
  });

  it("khali cart save nahi hota", () => {
    expect(shouldSaveMirror(null, { lines: [], rowVersion: 2 })).toBe(false);
    expect(shouldSaveMirror(null, { lines: [line], rowVersion: 2 })).toBe(true);
  });

  it("wahi cart dobara nahi likha jata, version badle to likha jata hai", () => {
    const previous = snapshot();
    expect(shouldSaveMirror(previous, { lines: [line], rowVersion: 1 })).toBe(false);
    expect(shouldSaveMirror(previous, { lines: [line], rowVersion: 2 })).toBe(true);
  });

  it("mirror key tenant + device se banti hai", () => {
    expect(mirrorKey("t1", "dev-1")).toBe("t1:dev-1");
    expect(activeLineCount(snapshot())).toBe(1);
  });
});

describe("service worker update", () => {
  it("nayi version milne par waiting, apply par applying, controllerchange par applied", () => {
    let state = nextUpdateState("idle", "found");
    expect(state).toBe("waiting");
    state = nextUpdateState(state, "apply");
    expect(state).toBe("applying");
    expect(nextUpdateState(state, "controllerchange")).toBe("applied");
  });

  it("'baad mein' dabane par wapas idle", () => {
    expect(nextUpdateState("waiting", "dismiss")).toBe("idle");
  });

  it("offline ho ya queue baqi ho to reload band rehta hai", () => {
    expect(promptDecision({ state: "waiting", online: false, pendingOps: 0 })).toEqual({
      show: true,
      blocked: true,
      reason: "offline",
    });
    expect(promptDecision({ state: "waiting", online: true, pendingOps: 2 }).reason).toBe("pending_ops");
    expect(promptDecision({ state: "waiting", online: true, pendingOps: 0 }).blocked).toBe(false);
    expect(promptDecision({ state: "idle", online: true, pendingOps: 0 }).show).toBe(false);
  });

  it("safeToReload sirf khali queue par", () => {
    expect(safeToReload({ pendingOps: 0, online: true })).toBe(true);
    expect(safeToReload({ pendingOps: 1, online: true })).toBe(false);
  });
});

describe("KDS round grouping", () => {
  const lines = [
    { id: "a", name: "Karahi", quantityMilli: 1000, sentRound: 1 },
    { id: "b", name: "Naan", quantityMilli: 2000, sentRound: 1 },
    { id: "c", name: "Chai", quantityMilli: 1000, sentRound: 2 },
  ];

  it("lines apne round mein aati hain, aakhri round 'current' hota hai", () => {
    const groups = groupByRound(lines);
    expect(groups.map((group) => group.round)).toEqual([1, 2]);
    expect(groups[0].quantityMilli).toBe(3000);
    expect(groups[1].isCurrent).toBe(true);
    expect(currentRoundLines(lines).map((line) => line.id)).toEqual(["c"]);
    expect(roundCount(lines)).toBe(2);
  });

  it("round na ho to 1", () => {
    expect(roundOf({ quantityMilli: 1000 })).toBe(1);
    expect(roundOf({ quantityMilli: 1000, sentRound: 0 })).toBe(1);
  });

  it("label code UI translate karta hai", () => {
    const groups = groupByRound(lines);
    expect(roundLabel(groups[0])).toBe("Round 1");
    expect(roundLabel(groups[1])).toBe("Round 2 · now");
  });

  it("ek hi round ho to grouping bhi ek hi deti hai (purana look barqarar)", () => {
    expect(groupByRound([lines[0], lines[1]])).toHaveLength(1);
    expect(groupByRound([])).toEqual([]);
  });

  it("draft lines se line→round ka naksha", () => {
    const map = roundsByDraftLine([
      { id: "l1", sent_round: 2 },
      { id: "l2", sent_round: null },
    ]);
    expect(map.get("l1")).toBe(2);
    expect(map.get("l2")).toBe(1);
  });
});

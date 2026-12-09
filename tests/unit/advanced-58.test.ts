import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIMITS,
  OVERRIDE_TOKEN_TTL_MS,
  canApprove,
  canUseOverrideToken,
  overrideDecision,
  overrideExpiry,
} from "@/lib/auth/override-policy";
import { applyBranchPrices, overrideSummary, planOverrideWrites } from "@/lib/menu/branch-price";
import { detectAnomalies, detectLateNightDrop, rankAnomalies } from "@/lib/analytics/anomaly";
import {
  EMPTY_SCANNER,
  feedScannerKey,
  looksLikeScan,
  matchScannedItem,
  shortcutFor,
  shortcutsEnabled,
} from "@/lib/pos/scanner";
import { isUrduText, lineAlign, pickReceiptText, receiptLanguage, wrapLine } from "@/lib/print/rtl";
import { resolvePrintRoute, shouldAutoPrintWhenKdsDown, type PrinterRow, type PrintRouteRow } from "@/lib/print/routing-core";
import { migrateLegacyQueue } from "@/lib/offline/legacy-queue";
import type { QueuedOrder } from "@/lib/offline/queue-core";
import type { OfflineOp } from "@/lib/offline/op";
import type { DailyCounters } from "@/lib/analytics/anomaly";

/**
 * Phase 58 — manager override, branch prices, alerts, scanner, RTL, routing,
 * legacy queue. Har test us niyam ko chhoo raha hai jo paisa ya security se juda hai.
 */

describe("manager override limits", () => {
  it("cashier limit ke andar khud kar sakta hai", () => {
    expect(overrideDecision({ action: "refund", role: "cashier", amountMinor: 10_000 })).toEqual({
      needsApproval: false,
      reason: "within_limit",
    });
  });

  it("limit se zyada par manager chahiye", () => {
    const decision = overrideDecision({ action: "refund", role: "cashier", amountMinor: 50_000 });
    expect(decision).toEqual({ needsApproval: true, reason: "over_limit" });
  });

  it("price change hamesha manager", () => {
    expect(overrideDecision({ action: "price_change", role: "cashier", amountMinor: 1 }).needsApproval).toBe(true);
  });

  it("manager ka apna PIN hi approval hai", () => {
    expect(overrideDecision({ action: "refund", role: "manager", amountMinor: 10_000_000 })).toEqual({
      needsApproval: false,
      reason: "manager_role",
    });
  });

  it("jo role hi allowed nahi us par approval", () => {
    expect(overrideDecision({ action: "void", role: "kitchen", amountMinor: 100 }).needsApproval).toBe(true);
  });

  it("sirf manager/owner approve kar sakte hain", () => {
    expect(canApprove("manager")).toBe(true);
    expect(canApprove("owner")).toBe(true);
    expect(canApprove("cashier")).toBe(false);
    expect(canApprove(null)).toBe(false);
  });

  it("token 10 minute chalta hai aur ek dafa", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    const row = {
      action: "refund",
      orderId: "order-1",
      usedAt: null,
      expiresAt: new Date(now + OVERRIDE_TOKEN_TTL_MS).toISOString(),
    };

    expect(canUseOverrideToken(row, { action: "refund", orderId: "order-1", now })).toEqual({ ok: true });
    expect(canUseOverrideToken(row, { action: "refund", orderId: "order-2", now })).toEqual({
      ok: false,
      reason: "wrong_order",
    });
    expect(canUseOverrideToken(row, { action: "void", orderId: "order-1", now })).toEqual({
      ok: false,
      reason: "wrong_action",
    });
    expect(canUseOverrideToken({ ...row, usedAt: new Date(now).toISOString() }, { action: "refund", now })).toEqual({
      ok: false,
      reason: "used",
    });
    expect(
      canUseOverrideToken(row, { action: "refund", now: now + OVERRIDE_TOKEN_TTL_MS + 1 }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("expiry helper future ki date deta hai", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    expect(new Date(overrideExpiry(now)).getTime()).toBe(now + OVERRIDE_TOKEN_TTL_MS);
    expect(DEFAULT_LIMITS.voidMinor).toBeGreaterThan(DEFAULT_LIMITS.refundMinor);
  });
});

describe("branch price overrides", () => {
  it("override sirf us branch ka item badalta hai", () => {
    const priced = applyBranchPrices(
      [
        { id: "chai", priceMinor: 30_000 },
        { id: "samosa", priceMinor: 5_000 },
      ],
      [{ itemId: "chai", priceMinor: 35_000 }],
    );
    expect(priced.find((row) => row.id === "chai")?.priceMinor).toBe(35_000);
    expect(priced.find((row) => row.id === "samosa")?.priceMinor).toBe(5_000);
  });

  it("khali chhori gayi row base par wapas (delete)", () => {
    const plan = planOverrideWrites([
      { itemId: "a", basePriceMinor: 10_000, branchPriceMinor: null },
      { itemId: "b", basePriceMinor: 10_000, branchPriceMinor: 12_000 },
    ]);
    expect(plan.deletes).toEqual(["a"]);
    expect(plan.upserts).toEqual([{ itemId: "b", priceMinor: 12_000 }]);
    expect(plan.errors).toEqual([]);
  });

  it("base ke barabar likhna bhi delete hai (ganda data nahi)", () => {
    const plan = planOverrideWrites([{ itemId: "a", basePriceMinor: 10_000, branchPriceMinor: 10_000 }]);
    expect(plan.deletes).toEqual(["a"]);
  });

  it("negative price error deta hai", () => {
    const plan = planOverrideWrites([{ itemId: "a", basePriceMinor: 10_000, branchPriceMinor: -1 }]);
    expect(plan.errors).toHaveLength(1);
  });

  it("summary batati hai kitne mehnge saste hain", () => {
    const summary = overrideSummary(
      [
        { itemId: "a", priceMinor: 12_000 },
        { itemId: "b", priceMinor: 8_000 },
      ],
      [
        { id: "a", priceMinor: 10_000 },
        { id: "b", priceMinor: 10_000 },
      ],
    );
    expect(summary).toEqual({ count: 2, higher: 1, lower: 1 });
  });
});

describe("anomaly alerts", () => {
  const base: DailyCounters = {
    ordersCount: 100,
    voidedOrders: 1,
    voidedLines: 0,
    refundCount: 0,
    refundMinor: 0,
    discountMinor: 0,
    salesMinor: 1_000_000,
    manualDiscounts: 0,
    noSaleDrawerOpens: 0,
    offlineOrders: 0,
  };

  it("normal din par koi alert nahi", () => {
    expect(detectAnomalies(base)).toEqual([]);
  });

  it("bohat zyada void par high alert", () => {
    const alerts = detectAnomalies({ ...base, voidedOrders: 20 }); // 20% void
    expect(alerts.map((a) => a.kind)).toContain("voids_spike");
    expect(alerts.find((a) => a.kind === "voids_spike")?.severity).toBe("high");
  });

  it("refund spike aur discount heavy alag alerts hain", () => {
    const alerts = detectAnomalies({
      ...base,
      refundMinor: 100_000,
      refundCount: 4,
      discountMinor: 300_000,
      manualDiscounts: 8,
    });
    expect(alerts.map((a) => a.kind)).toEqual(expect.arrayContaining(["refunds_spike", "discount_heavy"]));
  });

  it("drawer ka farq Rs 200 se zyada ho to alert", () => {
    const alerts = detectAnomalies(base, { drawerVarianceMinor: 50_000 });
    expect(alerts.map((a) => a.kind)).toContain("drawer_variance");
  });

  it("late night drop sirf tab jab peak ke baad gir jaye", () => {
    const flat = [
      { hour: 20, salesMinor: 100_000 },
      { hour: 21, salesMinor: 90_000 },
      { hour: 22, salesMinor: 95_000 },
    ];
    expect(detectLateNightDrop(flat)).toBeNull();

    const drop = [
      { hour: 19, salesMinor: 200_000 },
      { hour: 20, salesMinor: 150_000 },
      { hour: 21, salesMinor: 120_000 },
      { hour: 22, salesMinor: 5_000 },
    ];
    expect(detectLateNightDrop(drop)?.kind).toBe("late_night_drop");
  });

  it("high pehle, phir score", () => {
    const ranked = rankAnomalies(detectAnomalies({ ...base, voidedOrders: 20, noSaleDrawerOpens: 9 }));
    expect(ranked[0]?.severity).toBe("high");
  });
});

describe("scanner", () => {
  it("tez keys buffer mein, Enter par code", () => {
    let state = EMPTY_SCANNER;
    const keys = ["8", "9", "0", "1", "2", "3"];
    let now = 1_000;
    for (const key of keys) {
      const step = feedScannerKey(state, key, now);
      state = step.state;
      now += 10;
    }

    expect(looksLikeScan(state)).toBe(true);

    const final = feedScannerKey(state, "Enter", now);
    expect(final.kind).toBe("scanned");
    if (final.kind === "scanned") expect(final.code).toBe("890123");
  });

  it("dheere type karna scanner nahi (buffer reset)", () => {
    let state = feedScannerKey(EMPTY_SCANNER, "A", 1_000).state;
    state = feedScannerKey(state, "B", 2_000).state; // 1s gap
    expect(state.buffer).toBe("B");
  });

  it("chhota code (3 chars) Enter par ignore", () => {
    let state = EMPTY_SCANNER;
    for (const key of ["A", "B", "C"]) state = feedScannerKey(state, key, Date.now()).state;
    expect(feedScannerKey(state, "Enter", Date.now()).kind).toBe("ignored");
  });

  it("sku se item milta hai, duplicate sku se nahi", () => {
    const items = [
      { id: "1", sku: "890123", name: "Chai" },
      { id: "2", sku: "890123", name: "Chai large" },
      { id: "3", sku: "111", name: "Samosa" },
    ];
    expect(matchScannedItem(items, "111")?.id).toBe("3");
    expect(matchScannedItem(items, "890123")).toBeNull();
  });

  it("F-keys shortcuts hain, input mein nahi", () => {
    expect(shortcutFor("F2")).toBe("new_order");
    expect(shortcutFor("F4")).toBe("payment");
    expect(shortcutFor("a")).toBeNull();
    expect(shortcutsEnabled({ tagName: "INPUT" })).toBe(false);
    expect(shortcutsEnabled({ tagName: "DIV" })).toBe(true);
  });
});

describe("urdu receipts", () => {
  it("urdu detect", () => {
    expect(isUrduText("چائے")).toBe(true);
    expect(isUrduText("Chai")).toBe(false);
  });

  it("pc864 + urdu = urdu line; warna roman", () => {
    const line = { en: "1 x Chai", ur: "1 x چائے" };
    expect(pickReceiptText(line, { language: "ur", support: "pc864" })).toEqual({ text: "1 x چائے", hasUrdu: true });
    expect(pickReceiptText(line, { language: "ur", support: "pc437" }).hasUrdu).toBe(false);
    expect(pickReceiptText(line, { language: "en", support: "pc864" }).hasUrdu).toBe(false);
  });

  it("urdu line right-aligned hoti hai", () => {
    expect(lineAlign({ en: "x", align: "left" }, true)).toBe("right");
    expect(lineAlign({ en: "x" }, false)).toBe("left");
  });

  it("58mm par lambi line wrap hoti hai", () => {
    const wrapped = wrapLine("Chicken karahi full plate with extra raita and salad", 32);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.every((row) => row.length <= 32)).toBe(true);
  });

  it("language setting sirf en/ur maanti hai", () => {
    expect(receiptLanguage("ur")).toBe("ur");
    expect(receiptLanguage("fr")).toBe("en");
    expect(receiptLanguage(null)).toBe("en");
  });
});

describe("print routing", () => {
  const printers: PrinterRow[] = [
    { id: "p-receipt", name: "Counter", kind: "escpos", target: "tcp://1", paper: "80mm", charset: "pc437", isActive: true },
    { id: "p-kitchen", name: "Kitchen", kind: "escpos", target: "tcp://2", paper: "80mm", charset: "pc864", isActive: true },
    { id: "p-label", name: "Label", kind: "label", target: "tcp://3", paper: "label40x30", charset: "pc437", isActive: false },
  ];

  const routes: PrintRouteRow[] = [
    { station: "receipt", printerId: "p-receipt", fallbackPrinterId: null, printWhenKdsDown: false, priority: 10 },
    { station: "kitchen", printerId: "p-kitchen", fallbackPrinterId: "p-receipt", printWhenKdsDown: true, priority: 20 },
    { station: "bar", printerId: "p-label", fallbackPrinterId: "p-kitchen", printWhenKdsDown: false, priority: 30 },
  ];

  it("station ka apna printer milta hai", () => {
    const decision = resolvePrintRoute({ kind: "kot", station: "kitchen", printers, routes });
    expect(decision.printer?.id).toBe("p-kitchen");
    expect(decision.reason).toBe("routed");
  });

  it("receipt hamesha counter par", () => {
    const decision = resolvePrintRoute({ kind: "receipt", printers, routes });
    expect(decision.printer?.id).toBe("p-receipt");
  });

  it("band printer ka fallback use hota hai", () => {
    const decision = resolvePrintRoute({ kind: "kot", station: "bar", printers, routes });
    expect(decision.printer?.id).toBe("p-kitchen");
    expect(decision.usedFallback).toBe(true);
    expect(decision.reason).toBe("fallback");
  });

  it("koi printer na ho to null (chup chaap kuch print nahi)", () => {
    const decision = resolvePrintRoute({ kind: "kot", station: "grill", printers: [], routes });
    expect(decision.printer).toBeNull();
    expect(decision.reason).toBe("no_printer");
  });

  it("KDS down auto-print dono switch maangta hai", () => {
    expect(shouldAutoPrintWhenKdsDown({ kdsDown: true, tenantAuto: false, routes, station: "kitchen" })).toBe(false);
    expect(shouldAutoPrintWhenKdsDown({ kdsDown: false, tenantAuto: true, routes, station: "kitchen" })).toBe(false);
    expect(shouldAutoPrintWhenKdsDown({ kdsDown: true, tenantAuto: true, routes, station: "kitchen" })).toBe(true);
  });
});

describe("legacy offline queue merge", () => {
  const legacy: QueuedOrder[] = [
    {
      clientOrderId: "c-1",
      idempotencyKey: "c-1",
      payload: JSON.stringify({ clientOrderId: "c-1", lines: [] }),
      createdAt: 1,
      attempts: 0,
      status: "pending",
    },
    {
      clientOrderId: "c-2",
      idempotencyKey: "c-2",
      payload: JSON.stringify({ clientOrderId: "c-2", lines: [] }),
      createdAt: 2,
      attempts: 0,
      status: "synced",
    },
    {
      clientOrderId: "c-3",
      idempotencyKey: "c-3",
      payload: "{toota json",
      createdAt: 3,
      attempts: 1,
      status: "failed",
    },
  ];

  it("naye order ops mein, synced chhoot jate hain, toote payload alag", () => {
    const migration = migrateLegacyQueue(legacy, [], 1_000);
    expect(migration.ops).toHaveLength(1);
    expect(migration.ops[0]?.kind).toBe("order.create");
    expect(migration.alreadySynced).toEqual(["c-2"]);
    expect(migration.broken).toEqual(["c-3"]);
    expect(migration.duplicates).toEqual([]);
  });

  it("outbox mein pehle se ho to duplicate (double order nahi)", () => {
    const existing = [
      { id: "op-1", kind: "order.create", orderKey: "c-1", createdAt: 1 } as unknown as OfflineOp,
    ];
    const migration = migrateLegacyQueue(legacy, existing, 1_000);
    expect(migration.duplicates).toEqual(["c-1"]);
    expect(migration.ops).toHaveLength(0);
  });
});

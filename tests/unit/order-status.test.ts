import { describe, it, expect } from "vitest";
import {
  ORDER_STATUSES,
  allowedTransitions,
  canTransition,
  elapsedMinutes,
  isLate,
  isOrderStatus,
  isTerminal,
  nextKitchenAction,
  statusBadge,
  type OrderStatus,
} from "../../apps/web/lib/orders/status";

describe("order status machine", () => {
  it("allows the documented happy path", () => {
    const path: OrderStatus[] = ["open", "sent_to_kitchen", "ready", "served", "completed"];
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
    }
  });

  it("blocks every illegal jump", () => {
    const illegal: [OrderStatus, OrderStatus][] = [
      ["open", "ready"],
      ["open", "served"],
      ["open", "completed"],
      ["sent_to_kitchen", "served"],
      ["ready", "completed"],
      ["completed", "voided"],
      ["voided", "open"],
    ];

    for (const [from, to] of illegal) {
      expect(canTransition(from, to)).toBe(false);
    }
  });

  it("allows voiding from every live state but not from terminals", () => {
    for (const status of ["open", "sent_to_kitchen", "ready", "served"] as OrderStatus[]) {
      expect(canTransition(status, "voided")).toBe(true);
    }
    expect(canTransition("completed", "voided")).toBe(false);
    expect(canTransition("voided", "voided")).toBe(false);
  });

  it("marks completed and voided as terminal", () => {
    expect(isTerminal("completed")).toBe(true);
    expect(isTerminal("voided")).toBe(true);
    expect(isTerminal("served")).toBe(false);
    expect(allowedTransitions("completed")).toEqual([]);
  });

  it("never allows a self transition", () => {
    for (const status of ORDER_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it("maps the kitchen button to the next legal step", () => {
    expect(nextKitchenAction("sent_to_kitchen")).toEqual({ to: "ready", label: "Mark ready" });
    expect(nextKitchenAction("ready")).toEqual({ to: "served", label: "Mark served" });
    expect(nextKitchenAction("completed")).toBeNull();
    expect(nextKitchenAction("voided")).toBeNull();
  });

  it("validates status strings coming from the network", () => {
    expect(isOrderStatus("ready")).toBe(true);
    expect(isOrderStatus("READY")).toBe(false);
    expect(isOrderStatus("hacked")).toBe(false);
  });

  it("gives every status a badge label", () => {
    for (const status of ORDER_STATUSES) {
      expect(statusBadge(status).label.length).toBeGreaterThan(0);
    }
  });
});

describe("kitchen timers", () => {
  const created = "2026-03-10T12:00:00.000Z";

  it("counts elapsed minutes", () => {
    expect(elapsedMinutes(created, new Date("2026-03-10T12:07:30Z"))).toBe(7);
    expect(elapsedMinutes(created, new Date("2026-03-10T11:55:00Z"))).toBe(0);
    expect(elapsedMinutes("not-a-date")).toBe(0);
  });

  it("flags late tickets at the configured threshold", () => {
    const at16 = new Date("2026-03-10T12:16:00Z");
    expect(isLate(created, 15, at16)).toBe(true);
    expect(isLate(created, 20, at16)).toBe(false);
    expect(isLate(created, 0, at16)).toBe(false);
  });
});

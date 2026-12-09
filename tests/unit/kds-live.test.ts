import { describe, expect, it } from "vitest";
import {
  STATIONS,
  filterTicketsForStation,
  isStation,
  stationCounts,
  stationForDish,
  stationsInLines,
} from "../../apps/web/lib/kds/stations";
import {
  bumpTarget,
  canMove,
  isTerminal,
  nextStages,
  orderStatusForStage,
  recallTarget,
  stageForOrderStatus,
} from "../../apps/web/lib/kds/stage";
import {
  lateCount,
  shouldChime,
  sortTickets,
  ticketAgeMinutes,
  urgency,
} from "../../apps/web/lib/kds/timers";

const ticket = (id: string, stations: string[], createdAt = "2026-12-07T10:00:00.000Z", priority = false) => ({
  id,
  createdAt,
  priority,
  status: "sent_to_kitchen",
  lines: stations.map((station) => ({ station })),
});

describe("station routing", () => {
  it("paanch stations, aur ghalat value kitchen par gird jati hai", () => {
    expect(STATIONS).toEqual(["kitchen", "grill", "fry", "drinks", "dessert"]);
    expect(stationForDish("grill")).toBe("grill");
    expect(stationForDish("pizza-oven")).toBe("kitchen");
    expect(stationForDish(null)).toBe("kitchen");
    expect(isStation("fry")).toBe(true);
    expect(isStation("oven")).toBe(false);
  });

  it("ticket ki lines se stations nikalte hain", () => {
    expect(stationsInLines([{ station: "grill" }, { station: "kitchen" }, { station: "grill" }])).toEqual([
      "kitchen",
      "grill",
    ]);
    expect(stationsInLines([])).toEqual([]);
  });

  it("station filter par ticket ki sirf usi station ki lines rehti hain", () => {
    const tickets = [ticket("a", ["grill", "drinks"]), ticket("b", ["fry"])];
    const grill = filterTicketsForStation(tickets, "grill");
    expect(grill).toHaveLength(1);
    expect(grill[0]?.lines).toHaveLength(1);

    expect(filterTicketsForStation(tickets, "all")).toHaveLength(2);
    expect(filterTicketsForStation(tickets, "dessert")).toEqual([]);
  });

  it("tabs ke counts", () => {
    const counts = stationCounts([ticket("a", ["grill"]), ticket("b", ["grill", "fry"])]);
    expect(counts.all).toBe(2);
    expect(counts.grill).toBe(2);
    expect(counts.fry).toBe(1);
    expect(counts.drinks).toBe(0);
  });
});

describe("stage machine", () => {
  it("dine-in ka safar", () => {
    expect(nextStages("received", "dine_in")).toEqual(["accepted", "cancelled"]);
    expect(canMove("accepted", "preparing", "dine_in")).toBe(true);
    expect(canMove("preparing", "ready", "dine_in")).toBe(true);
    expect(canMove("ready", "served", "dine_in")).toBe(true);
    expect(canMove("served", "completed", "dine_in")).toBe(true);
  });

  it("delivery ready hone par out_for_delivery jata hai, served nahi", () => {
    expect(nextStages("ready", "delivery")).toContain("out_for_delivery");
    expect(nextStages("ready", "delivery")).not.toContain("served");
    expect(canMove("ready", "served", "delivery")).toBe(false);
  });

  it("peechhe jana mana hai, terminal se kuch nahi", () => {
    expect(canMove("preparing", "received", "dine_in")).toBe(false);
    expect(canMove("completed", "served", "dine_in")).toBe(false);
    expect(nextStages("completed", "dine_in")).toEqual([]);
    expect(nextStages("cancelled", "dine_in")).toEqual([]);
    expect(isTerminal("completed")).toBe(true);
    expect(isTerminal("ready")).toBe(false);
  });

  it("bump agla qadam deta hai, recall ek qadam peeche", () => {
    expect(bumpTarget("preparing", "dine_in")).toBe("ready");
    expect(bumpTarget("completed", "dine_in")).toBeNull();
    expect(recallTarget("ready", "dine_in")).toBe("preparing");
    expect(recallTarget("out_for_delivery", "delivery")).toBe("ready");
    expect(recallTarget("cancelled", "dine_in")).toBeNull();
  });

  it("orders.status se mapping — cancelled voided hai", () => {
    expect(orderStatusForStage("preparing")).toBe("sent_to_kitchen");
    expect(orderStatusForStage("cancelled")).toBe("voided");
    expect(orderStatusForStage("out_for_delivery")).toBe("served");
    expect(stageForOrderStatus("sent_to_kitchen", "dine_in")).toBe("preparing");
    expect(stageForOrderStatus("served", "delivery")).toBe("out_for_delivery");
    expect(stageForOrderStatus("voided", "dine_in")).toBe("cancelled");
  });
});

describe("timers", () => {
  const now = new Date("2026-12-07T10:20:00.000Z");

  it("waqt minutes mein, ghalat date par zero", () => {
    expect(ticketAgeMinutes("2026-12-07T10:05:00.000Z", now)).toBe(15);
    expect(ticketAgeMinutes("not-a-date", now)).toBe(0);
    expect(ticketAgeMinutes("2026-12-07T11:00:00.000Z", now)).toBe(0);
  });

  it("urgency: 60% par warn, 100% par late, 200% par critical", () => {
    expect(urgency(0, 15)).toBe("fresh");
    expect(urgency(9, 15)).toBe("warn");
    expect(urgency(15, 15)).toBe("late");
    expect(urgency(30, 15)).toBe("critical");
    expect(urgency(60, 0)).toBe("fresh");
  });

  it("rush pehle, phir purana pehle", () => {
    const sorted = sortTickets([
      ticket("new", ["grill"], "2026-12-07T10:10:00.000Z"),
      ticket("rush", ["grill"], "2026-12-07T10:12:00.000Z", true),
      ticket("old", ["grill"], "2026-12-07T10:01:00.000Z"),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["rush", "old", "new"]);
  });

  it("late count aur naye ticket par chime", () => {
    const tickets = [
      { id: "a", createdAt: "2026-12-07T10:18:00.000Z" },
      { id: "b", createdAt: "2026-12-07T09:50:00.000Z" },
    ];
    expect(lateCount(tickets, now, 15)).toBe(1);
    expect(shouldChime(["a"], ["a", "c"])).toBe(true);
    expect(shouldChime(["a", "c"], ["a", "c"])).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_ADDON_ROUND,
  addonChain,
  addonHintKey,
  addonParent,
  canStartAddon,
  isSettled,
  latestRound,
  nextRound,
  roundLabel,
  roundShort,
  roundsTotals,
  unsettledRounds,
  type RoundRow,
} from "../../apps/web/lib/pos/addons";

function round(overrides: Partial<RoundRow> = {}): RoundRow {
  return {
    orderId: "11111111-1111-1111-1111-111111111111",
    orderNumber: 1,
    status: "completed",
    totalMinor: 50_000,
    paidMinor: 50_000,
    addonRound: 1,
    addonOf: null,
    settled: true,
    createdAt: "2026-01-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("add-on rounds — helpers", () => {
  it("settled means paid covers the bill", () => {
    expect(isSettled({ status: "completed", totalMinor: 1_000, paidMinor: 1_000 })).toBe(true);
    expect(isSettled({ status: "served", totalMinor: 1_000, paidMinor: 1_000 })).toBe(true);
    expect(isSettled({ status: "served", totalMinor: 1_000, paidMinor: 999 })).toBe(false);
    expect(isSettled({ status: "open", totalMinor: 1_000, paidMinor: 0 })).toBe(false);
  });

  it("a voided round is never settled, even if paid", () => {
    expect(isSettled({ status: "voided", totalMinor: 1_000, paidMinor: 1_000 })).toBe(false);
  });

  it("rounds count up and stop at the cap", () => {
    expect(nextRound(1)).toBe(2);
    expect(nextRound(2)).toBe(3);
    expect(nextRound(MAX_ADDON_ROUND)).toBe(MAX_ADDON_ROUND);
    expect(nextRound(98)).toBe(99);
  });

  it("round labels", () => {
    expect(roundLabel(1)).toBe("Round 1");
    expect(roundLabel(3)).toBe("Round 3");
    expect(roundShort(1)).toBe("R1");
    expect(roundShort(12)).toBe("R12");
  });

  it("latestRound picks the newest by time, not array order", () => {
    const older = round({ orderId: "a", createdAt: "2026-01-01T10:00:00.000Z" });
    const newer = round({ orderId: "b", addonRound: 2, createdAt: "2026-01-01T11:00:00.000Z" });

    expect(latestRound([newer, older])?.orderId).toBe("b");
    expect(latestRound([])).toBeNull();
  });

  it("add-on is only allowed when every round is settled", () => {
    expect(canStartAddon([])).toBe(false);
    expect(canStartAddon([round()])).toBe(true);
    expect(canStartAddon([round(), round({ addonRound: 2 })])).toBe(true);
    expect(canStartAddon([round(), round({ addonRound: 2, status: "open", paidMinor: 0 })])).toBe(false);
  });

  it("addonParent is the newest round of a settled table", () => {
    const first = round({ orderId: "first", createdAt: "2026-01-01T10:00:00.000Z" });
    const second = round({
      orderId: "second",
      addonRound: 2,
      addonOf: "first",
      createdAt: "2026-01-01T11:00:00.000Z",
    });

    expect(addonParent([first, second])?.orderId).toBe("second");
    expect(addonParent([round({ status: "open", paidMinor: 0 })])).toBeNull();
  });

  it("unsettledRounds lists exactly the unpaid ones", () => {
    const rows = [
      round({ orderId: "a" }),
      round({ orderId: "b", addonRound: 2, status: "sent_to_kitchen", paidMinor: 0 }),
    ];

    expect(unsettledRounds(rows).map((row) => row.orderId)).toEqual(["b"]);
  });

  it("totals add up rounds and keep dues honest", () => {
    const rows = [
      round({ totalMinor: 50_000, paidMinor: 50_000 }),
      round({
        orderId: "z",
        addonRound: 2,
        status: "served",
        totalMinor: 8_000,
        paidMinor: 3_000,
        settled: false,
        createdAt: "2026-01-01T11:00:00.000Z",
      }),
    ];

    const totals = roundsTotals(rows);
    expect(totals.rounds).toBe(2);
    expect(totals.totalMinor).toBe(58_000);
    expect(totals.paidMinor).toBe(53_000);
    expect(totals.dueMinor).toBe(5_000);
    expect(totals.lastRound).toBe(2);
  });

  it("voided rounds are left out of totals", () => {
    const totals = roundsTotals([round(), round({ orderId: "v", status: "voided", addonRound: 2 })]);
    expect(totals.rounds).toBe(1);
    expect(totals.totalMinor).toBe(50_000);
    expect(totals.lastRound).toBe(1);
  });

  it("addonChain sorts by round then time", () => {
    const second = round({ orderId: "second", addonRound: 2, createdAt: "2026-01-01T11:00:00.000Z" });
    const first = round({ orderId: "first", addonRound: 1, createdAt: "2026-01-01T10:00:00.000Z" });

    expect(addonChain([second, first]).map((row) => row.orderId)).toEqual(["first", "second"]);
  });

  it("error hints map to translation keys", () => {
    expect(addonHintKey("not_settled")).toBe("The previous round is not settled yet");
    expect(addonHintKey("wrong_table")).toBe("An add-on must stay on the same table");
    expect(addonHintKey("anything-else")).toBe("The add-on round could not be started");
  });
});

describe("add-on rounds — wiring", () => {
  const root = path.resolve(__dirname, "../..");

  it("migration adds both columns and both RPCs", () => {
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/0028_addon_orders.sql"), "utf8");

    expect(sql).toContain("add column if not exists addon_of uuid");
    expect(sql).toContain("add column if not exists addon_round smallint");
    expect(sql).toContain("function public.order_addon_open");
    expect(sql).toContain("function public.order_addon_link");
    expect(sql).toContain("function public.order_is_settled");
    expect(sql).toContain("function public.table_rounds");
  });

  it("every migration is listed for the combined file", () => {
    const combine = fs.readFileSync(path.join(root, "scripts/combine-migrations.mjs"), "utf8");
    expect(combine).toContain("0028_addon_orders.sql");
  });

  it("POS order API accepts addonOf and links after creating", () => {
    const route = fs.readFileSync(path.join(root, "apps/web/app/api/pos/orders/route.ts"), "utf8");

    expect(route).toContain("addonOf");
    expect(route).toContain("order_is_settled");
    expect(route).toContain("linkAddonOrder");
    expect(route).toContain("order.addon_created");
  });

  it("guest ordering can open an add-on round after payment", () => {
    const lib = fs.readFileSync(path.join(root, "apps/web/lib/public/place-order.ts"), "utf8");

    expect(lib).toContain("openAddonRound");
    expect(lib).toContain("linkAddonOrder");
    expect(lib).toContain('error: "session_required"');
  });

  it("bill sheet offers the add-on round", () => {
    const sheet = fs.readFileSync(path.join(root, "apps/web/components/pos/table-bill-sheet.tsx"), "utf8");
    expect(sheet).toContain("onAddon");
    expect(sheet).toContain("Add-on order");
    expect(sheet).toContain("addonRound");
  });

  it("POS terminal carries the add-on into the payload and clears it after", () => {
    const terminal = fs.readFileSync(path.join(root, "apps/web/components/pos/pos-terminal.tsx"), "utf8");

    expect(terminal).toContain("addonOf");
    expect(terminal).toContain("setAddon(null)");
    expect(terminal).toContain("Previous bill stays paid");
  });
});

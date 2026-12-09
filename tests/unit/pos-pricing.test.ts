import { describe, it, expect } from "vitest";
import { priceCart, buildBillingInput, PricingError, type MenuPricingRow } from "../../apps/web/lib/pos/pricing";
import { businessDateFor } from "../../apps/web/lib/pos/settings";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const menu = new Map<string, MenuPricingRow>([
  [
    "biryani",
    {
      itemId: "biryani",
      name: "Chicken Biryani",
      basePriceMinor: 45000,
      taxRateId: "gst",
      taxName: "GST 16%",
      taxRateBps: 1600,
      taxInclusive: true,
    },
  ],
  [
    "naan",
    {
      itemId: "naan",
      name: "Naan",
      basePriceMinor: 3000,
      taxRateId: "gst",
      taxName: "GST 16%",
      taxRateBps: 1600,
      taxInclusive: true,
    },
  ],
  [
    "water",
    {
      itemId: "water",
      name: "Water",
      basePriceMinor: 8000,
      taxRateId: null,
      taxName: null,
      taxRateBps: null,
      taxInclusive: true,
    },
  ],
]);

describe("pos pricing bridge", () => {
  it("prices a cart exactly like the billing engine", () => {
    const totals = priceCart(
      [
        { lineId: "1", itemId: "biryani", quantityMilli: 2000, modifiers: [] },
        { lineId: "2", itemId: "naan", quantityMilli: 3000, modifiers: [] },
      ],
      { menu },
    );

    expect(totals.subtotalMinor).toBe(99000);
    expect(totals.totalMinor).toBe(99000);
    expect(totals.taxMinor).toBe(13655);
  });

  it("applies modifier deltas from the menu row", () => {
    const totals = priceCart(
      [
        {
          lineId: "1",
          itemId: "biryani",
          quantityMilli: 1000,
          modifiers: [{ optionId: "o1", name: "Extra raita", priceDeltaMinor: 5000, quantity: 1 }],
        },
      ],
      { menu },
    );

    expect(totals.subtotalMinor).toBe(50000);
    expect(totals.taxMinor).toBe(6897);
  });

  it("rounds the total to the nearest rupee", () => {
    const totals = priceCart([{ lineId: "1", itemId: "water", quantityMilli: 1000, modifiers: [] }], {
      menu,
      roundingUnitMinor: 100,
    });

    expect(totals.totalMinor).toBe(8000);
    expect(totals.roundingMinor).toBe(0);
  });

  it("rejects an empty cart", () => {
    expect(() => priceCart([], { menu })).toThrow(PricingError);
  });

  it("rejects unknown items before any money is computed", () => {
    expect(() =>
      priceCart([{ lineId: "1", itemId: "ghost", quantityMilli: 1000, modifiers: [] }], { menu }),
    ).toThrow(PricingError);
  });

  it("rejects invalid quantities", () => {
    expect(() =>
      priceCart([{ lineId: "1", itemId: "naan", quantityMilli: 0, modifiers: [] }], { menu }),
    ).toThrow(PricingError);
  });

  it("builds frozen line snapshots with tax data", () => {
    const lines = buildBillingInput([{ lineId: "1", itemId: "biryani", quantityMilli: 1000, modifiers: [] }], {
      menu,
    });

    expect(lines[0]?.tax?.rateBps).toBe(1600);
    expect(lines[0]?.tax?.mode).toBe("inclusive");
    expect(lines[0]?.unitPriceMinor).toBe(45000);
  });
});

describe("business day resolution", () => {
  it("keeps late-night sales inside the previous business day", () => {
    const at3am = new Date("2026-03-10T22:00:00Z");
    expect(businessDateFor(at3am, "Asia/Karachi", "05:00")).toBe("2026-03-10");
  });

  it("rolls to the next business day after the cutoff", () => {
    const atNoon = new Date("2026-03-10T09:00:00Z");
    expect(businessDateFor(atNoon, "Asia/Karachi", "05:00")).toBe("2026-03-10");
  });

  it("uses the branch timezone, not UTC", () => {
    const instant = new Date("2026-03-10T22:00:00Z");
    expect(businessDateFor(instant, "Asia/Karachi", "00:00")).toBe("2026-03-11");
    expect(businessDateFor(instant, "UTC", "00:00")).toBe("2026-03-10");
  });

  it("treats pre-cutoff hours as the previous business day", () => {
    const justAfterMidnight = new Date("2026-03-10T22:00:00Z");
    expect(businessDateFor(justAfterMidnight, "Asia/Karachi", "05:00")).toBe("2026-03-10");
  });
});

describe("pos menu view contract", () => {
  it("exposes every column the POS loader selects", () => {
    // Phase 30: naye columns baad ki migrations mein bhi aa sakte hain (0021 = default_course)
    const migrationsDir = join(process.cwd(), "../../supabase/migrations");
    const sql = readdirSync(migrationsDir)
      .filter((file) => file.endsWith(".sql"))
      .map((file) => readFileSync(join(migrationsDir, file), "utf8"))
      .join("\n");
    const loader = readFileSync(join(process.cwd(), "lib/pos/menu.ts"), "utf8");

    const selected = loader
      .match(/from\("pos_menu"\)\s*\.select\(\s*"([^"]+)"/)?.[1]
      ?.split(",")
      .map((column) => column.trim())
      .filter(Boolean);

    expect(selected && selected.length > 10).toBe(true);
    for (const column of selected ?? []) {
      expect(sql).toContain(column.split(":").pop()?.trim() ?? column);
    }
  });
});

describe("order payload contract", () => {
  it("matches the JSON shape that create_order() consumes", async () => {
    const { buildOrderPayload } = await import("../../apps/web/lib/pos/payload");
    const { CURRENCIES } = await import("@restaurant/money");

    const cart = [
      {
        lineId: "1",
        itemId: "biryani",
        quantityMilli: 1000,
        modifiers: [{ optionId: "o1", name: "Extra raita", priceDeltaMinor: 5000, quantity: 1 }],
      },
    ];
    const totals = priceCart(cart, { menu });
    const payload = buildOrderPayload({
      tenantId: "11111111-1111-1111-1111-111111111111",
      branchId: "a1111111-1111-1111-1111-111111111111",
      businessDate: "2026-03-10",
      clientOrderId: "8f0e4c22-1111-4222-8333-444455556666",
      idempotencyKey: "tenant:8f0e4c22",
      orderType: "takeaway",
      profileId: "b1111111-1111-1111-1111-111111111111",
      currency: CURRENCIES.PKR,
      taxMode: "inclusive",
      totals,
      cart,
    });

    expect(payload).toMatchObject({
      tenant_id: "11111111-1111-1111-1111-111111111111",
      branch_id: "a1111111-1111-1111-1111-111111111111",
      business_date: "2026-03-10",
      currency: "PKR",
      currency_exponent: 2,
      tax_mode: "inclusive",
      subtotal_minor: 50000,
      total_minor: 50000,
      source: "pos",
      status: "sent_to_kitchen",
    });

    const lines = payload.lines as Array<Record<string, unknown>>;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      menu_item_id: "biryani",
      name: "Chicken Biryani",
      unit_price_minor: 45000,
      quantity_milli: 1000,
      gross_minor: 50000,
      tax_rate_bps: 1600,
      tax_inclusive: true,
    });
    expect((lines[0]?.modifiers as Array<Record<string, unknown>>)[0]).toMatchObject({
      modifier_option_id: "o1",
      price_delta_minor: 5000,
      quantity: 1,
    });
  });

  it("keeps totals reconcilable after tax and discount", async () => {
    const { buildOrderPayload } = await import("../../apps/web/lib/pos/payload");
    const { CURRENCIES } = await import("@restaurant/money");

    const cart = [{ lineId: "1", itemId: "biryani", quantityMilli: 2000, modifiers: [] }];
    const totals = priceCart(cart, { menu, orderDiscountMinor: 10000, roundingUnitMinor: 100 });
    const payload = buildOrderPayload({
      tenantId: "t",
      branchId: "b",
      businessDate: "2026-03-10",
      clientOrderId: "c",
      idempotencyKey: "k",
      orderType: "dine_in",
      profileId: "p",
      currency: CURRENCIES.PKR,
      taxMode: "inclusive",
      totals,
      cart,
    });

    const sum =
      (payload.subtotal_minor as number) -
      (payload.discount_minor as number) +
      (payload.rounding_minor as number);

    expect(sum).toBe(payload.total_minor);
  });
});

describe("payload ↔ SQL drift guard", () => {
  it("sends every key the create_order() function reads", async () => {
    const { buildOrderPayload } = await import("../../apps/web/lib/pos/payload");
    const { CURRENCIES } = await import("@restaurant/money");
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");

    const sql = readFileSync(join(process.cwd(), "../../supabase/migrations/0004_orders.sql"), "utf8");
    const functionBody = sql.slice(sql.indexOf("create or replace function public.create_order"));

    const required = new Set<string>();
    for (const match of functionBody.matchAll(/p_payload\s*->>\s*'([a-z_]+)'/g)) {
      required.add(match[1] as string);
    }

    const cart = [{ lineId: "1", itemId: "biryani", quantityMilli: 1000, modifiers: [] }];
    const payload = buildOrderPayload({
      tenantId: "t",
      branchId: "b",
      businessDate: "2026-03-10",
      clientOrderId: "c",
      idempotencyKey: "k",
      orderType: "takeaway",
      profileId: "p",
      currency: CURRENCIES.PKR,
      taxMode: "inclusive",
      totals: priceCart(cart, { menu }),
      cart,
    });

    const provided = new Set(Object.keys(payload));
    const missing = [...required].filter((key) => !provided.has(key));

    expect(missing).toEqual([]);
    expect(required.size).toBeGreaterThan(15);
  });
});

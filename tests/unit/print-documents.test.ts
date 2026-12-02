import { describe, it, expect } from "vitest";
import { CURRENCIES } from "@restaurant/money";
import {
  buildKot,
  buildReceipt,
  formatQuantity,
  type DocumentBranding,
  type PrintOrder,
} from "../../apps/web/lib/print/documents";

const branding: DocumentBranding = {
  tenantName: "Demo Restaurant",
  branchName: "Gulshan Branch",
  header: "Thanks for dining with us",
  footer: "Powered by Restaurant SaaS",
  displayDecimals: 0,
};

const order: PrintOrder = {
  orderNumber: 42,
  businessDate: "2026-03-10",
  orderType: "dine_in",
  status: "sent_to_kitchen",
  tableLabel: "T-4",
  customerName: "Ali",
  customerPhone: "+923001234567",
  notes: "No cutlery",
  createdAt: "2026-03-10T12:00:00.000Z",
  currency: { ...CURRENCIES.PKR, exponent: 2 },
  currencyExponent: 2,
  taxMode: "inclusive",
  subtotalMinor: 99000,
  discountMinor: 0,
  serviceChargeMinor: 0,
  taxMinor: 13655,
  tipMinor: 0,
  roundingMinor: 0,
  totalMinor: 99000,
  taxBreakdown: [
    { name: "GST 16%", rateBps: 1600, taxMinor: 13655 },
  ],
  lines: [
    {
      name: "Chicken Biryani",
      quantityMilli: 2000,
      unitPriceMinor: 45000,
      totalMinor: 90000,
      taxMinor: 12414,
      notes: "extra spicy",
      modifiers: [{ name: "Extra raita", priceDeltaMinor: 5000, quantity: 1 }],
    },
    {
      name: "Naan",
      quantityMilli: 3000,
      unitPriceMinor: 3000,
      totalMinor: 9000,
      taxMinor: 1241,
      notes: null,
      modifiers: [],
    },
  ],
};

describe("print — quantities", () => {
  it("shows whole numbers without decimals and weighed items with three", () => {
    expect(formatQuantity(2000)).toBe("2");
    expect(formatQuantity(1000)).toBe("1");
    expect(formatQuantity(750)).toBe("0.75");
    expect(formatQuantity(250)).toBe("0.25");
  });
});

describe("print — KOT", () => {
  it("prints only what the kitchen needs", () => {
    const kot = buildKot(order, branding);

    expect(kot.title).toBe("Gulshan Branch — KOT");
    expect(kot.meta).toContain("#42");
    expect(kot.meta).toContain("Table T-4");
    expect(kot.meta).toContain("dine in");
    expect(kot.lines).toHaveLength(2);
    expect(kot.lines[0]).toMatchObject({
      quantity: "2",
      name: "Chicken Biryani",
      notes: "extra spicy",
    });
    expect(kot.lines[0]?.modifiers).toEqual(["Extra raita"]);
    expect(kot.footerNote).toBe("No cutlery");
  });

  it("never leaks prices to the kitchen ticket", () => {
    const kot = buildKot(order, branding);
    const serialised = JSON.stringify(kot);
    expect(serialised).not.toContain("Rs");
    expect(serialised).not.toContain("90000");
  });
});

describe("print — receipt", () => {
  it("shows totals in the tenant's display precision", () => {
    const receipt = buildReceipt(order, branding);
    const total = receipt.totals.find((row) => row.label === "TOTAL");

    expect(total?.amount).toBe("Rs 990");
    expect(total?.emphasis).toBe(true);
  });

  it("keeps full precision when decimals are enabled", () => {
    const receipt = buildReceipt(order, { ...branding, displayDecimals: 2 });
    const line = receipt.lines[0];

    expect(line?.amount).toBe("Rs 900.00");
    expect(receipt.totals.find((row) => row.label === "TOTAL")?.amount).toBe("Rs 990.00");
  });

  it("includes modifiers with their surcharge", () => {
    const receipt = buildReceipt(order, branding);
    expect(receipt.lines[0]?.modifiers).toEqual(["Extra raita (+Rs 50)"]);
    expect(receipt.lines[1]?.modifiers).toEqual([]);
  });

  it("labels inclusive tax correctly", () => {
    const receipt = buildReceipt(order, branding);
    expect(receipt.taxLines[0]?.label).toBe("GST 16% (16.00% incl.)");
    expect(receipt.taxLines[0]?.amount).toBe("Rs 137");
  });

  it("omits zero-value rows", () => {
    const receipt = buildReceipt(order, branding);
    const labels = receipt.totals.map((row) => row.label);

    expect(labels).not.toContain("Discount");
    expect(labels).not.toContain("Tip");
    expect(labels).not.toContain("Rounding");
  });

  it("adds discount, service charge, tip and rounding when present", () => {
    const receipt = buildReceipt(
      { ...order, discountMinor: 10000, serviceChargeMinor: 4900, tipMinor: 5000, roundingMinor: 100 },
      branding,
    );
    const labels = receipt.totals.map((row) => row.label);

    expect(labels).toContain("Discount");
    expect(labels).toContain("Service charge");
    expect(labels).toContain("Tip");
    expect(labels).toContain("Rounding");
  });

  it("prints the header and footer for branding", () => {
    const receipt = buildReceipt(order, branding);
    expect(receipt.footer).toContain("Powered by Restaurant SaaS");
    expect(receipt.footer).toContain("Thanks for dining with us");
    expect(receipt.header).toContain("Order #42");
    expect(receipt.header).toContain("Table T-4");
  });
});

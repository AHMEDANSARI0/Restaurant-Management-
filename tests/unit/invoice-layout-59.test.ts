import { describe, expect, it } from "vitest";
import {
  COLUMNS,
  buildInvoiceLayout,
  moneyText,
  pageLabel,
  qtyText,
  type InvoiceInput,
} from "@/lib/print/pdf-layout";

/**
 * Phase 59 — invoice ka layout.
 *
 * Do niyam jo tor kar dekhe jaate hain:
 *   1. **Totals sirf aakhri page** par aate hain (beech ke page par nahi).
 *   2. Line kabhi do page par nahi tooti (qty/amount ek hi page par rehte hain).
 *   3. Paisa hamesha 2 decimal — "Rs 1250" jaisa jhoota round nahi.
 */

function input(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    tenantName: "Karahi House",
    branchName: "Gulshan",
    invoiceNumber: "INV-20261201-0007",
    issuedAt: "2026-12-01T14:30:00.000Z",
    orderNumber: 7,
    currencySymbol: "Rs",
    currencyExponent: 2,
    lines: [
      { name: "Chicken Karahi", quantityMilli: 1000, unitPriceMinor: 125000, totalMinor: 125000 },
      { name: "Naan", quantityMilli: 3000, unitPriceMinor: 2000, totalMinor: 6000 },
    ],
    subtotalMinor: 131000,
    discountMinor: 0,
    serviceChargeMinor: 0,
    taxMinor: 0,
    totalMinor: 131000,
    paidMinor: 131000,
    ...overrides,
  };
}

describe("moneyText", () => {
  it("hamesha 2 decimal likhta hai", () => {
    expect(moneyText(125000, "Rs", 2)).toBe("Rs 1,250.00");
    expect(moneyText(1250, "Rs", 2)).toBe("Rs 12.50");
    expect(moneyText(5, "Rs", 2)).toBe("Rs 0.05");
    expect(moneyText(0, "Rs", 2)).toBe("Rs 0.00");
  });

  it("hazaar ke comma darta hai", () => {
    expect(moneyText(123456789, "Rs", 2)).toBe("Rs 1,234,567.89");
  });

  it("negative (discount/refund) par minus laata hai", () => {
    expect(moneyText(-50000, "Rs", 2)).toBe("-Rs 500.00");
  });

  it("exponent 0 (JPY jaisi currency) par decimal nahi", () => {
    expect(moneyText(1500, "¥", 0)).toBe("¥ 1,500");
  });
});

describe("qtyText", () => {
  it("poori quantity saaf likhta hai", () => {
    expect(qtyText(1000)).toBe("1");
    expect(qtyText(3000)).toBe("3");
  });

  it("aadhi quantity 1.5 (kilo wali cheez)", () => {
    expect(qtyText(1500)).toBe("1.5");
    expect(qtyText(250)).toBe("0.25");
  });
});

describe("buildInvoiceLayout", () => {
  it("do line ka invoice ek page par, totals usi page par", () => {
    const layout = buildInvoiceLayout(input());
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].showTotals).toBe(true);
    expect(layout.pages[0].lines).toHaveLength(2);
    expect(layout.pages[0].lines[0].text).toBe("1 x Chicken Karahi");
    expect(layout.pages[0].lines[0].amount).toBe("Rs 1,250.00");
    expect(pageLabel(layout.pages[0])).toBe("Page 1 of 1");
  });

  it("A4 par 30 se zyada line = 2 page, totals sirf aakhri par", () => {
    const lines = Array.from({ length: 31 }, (_, index) => ({
      name: `Item ${index + 1}`,
      quantityMilli: 1000,
      unitPriceMinor: 10000,
      totalMinor: 10000,
    }));
    const layout = buildInvoiceLayout(
      input({ lines, subtotalMinor: 310000, totalMinor: 310000, paidMinor: 310000 }),
    );
    expect(layout.pages).toHaveLength(2);
    expect(layout.pages[0].showTotals).toBe(false);
    expect(layout.pages[1].showTotals).toBe(true);
    expect(layout.pages[0].lines).toHaveLength(30);
    expect(layout.pages[1].lines).toHaveLength(1);
    expect(pageLabel(layout.pages[1])).toBe("Page 2 of 2");
  });

  it("A5 par 20 line per page (chhota bill)", () => {
    const lines = Array.from({ length: 21 }, (_, index) => ({
      name: `Item ${index + 1}`,
      quantityMilli: 1000,
      unitPriceMinor: 1000,
      totalMinor: 1000,
    }));
    const layout = buildInvoiceLayout(input({ lines, pageSize: "A5" }));
    expect(layout.linesPerPage).toBe(20);
    expect(layout.pages).toHaveLength(2);
    expect(layout.meta.pageSize).toBe("A5");
  });

  it("note wali line apni alag continuation line banati hai", () => {
    const layout = buildInvoiceLayout(
      input({
        lines: [
          {
            name: "Chicken Karahi",
            quantityMilli: 1000,
            unitPriceMinor: 125000,
            totalMinor: 125000,
            note: "less spicy, extra ginger",
          },
        ],
      }),
    );
    expect(layout.pages[0].lines).toHaveLength(2);
    expect(layout.pages[0].lines[1].isContinuation).toBe(true);
    expect(layout.pages[0].lines[1].text).toContain("less spicy");
    expect(layout.pages[0].lines[1].amount).toBe("");
  });

  it("lambi line COLUMNS.name par katti hai (page se bahar nahi jati)", () => {
    const longName = "Mutton".repeat(20);
    const layout = buildInvoiceLayout(
      input({
        lines: [{ name: longName, quantityMilli: 1000, unitPriceMinor: 1000, totalMinor: 1000 }],
      }),
    );
    const text = layout.pages[0].lines[0].text;
    expect(text.length).toBeLessThanOrEqual(COLUMNS.name + 2 + 4);
    expect(text).toContain("…");
  });

  it("discount/tax/tip rows sirf jab ho tab aate hain", () => {
    const plain = buildInvoiceLayout(input());
    expect(plain.totals.rows.map((row) => row.label)).toEqual(["Subtotal"]);

    const full = buildInvoiceLayout(
      input({ discountMinor: 5000, serviceChargeMinor: 2000, taxMinor: 16000, tipMinor: 1000 }),
    );
    expect(full.totals.rows.map((row) => row.label)).toEqual([
      "Subtotal",
      "Discount",
      "Service charge",
      "Tax",
      "Tip",
    ]);
    // Discount minus mein dikhta hai (customer ko saaf).
    expect(full.totals.rows[1].amount.startsWith("-")).toBe(true);
  });

  it("balance = total - paid, kabhi negative nahi", () => {
    const partial = buildInvoiceLayout(input({ paidMinor: 100000 }));
    expect(partial.totals.balance).toBe("Rs 310.00");

    const overpaid = buildInvoiceLayout(input({ paidMinor: 999999 }));
    expect(overpaid.totals.balance).toBe("Rs 0.00");
  });

  it("khali invoice bhi ek page deta hai", () => {
    const layout = buildInvoiceLayout(input({ lines: [], subtotalMinor: 0, totalMinor: 0, paidMinor: 0 }));
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].lines).toHaveLength(0);
    expect(layout.pages[0].showTotals).toBe(true);
  });

  it("table aur customer header mein aate hain", () => {
    const layout = buildInvoiceLayout(input({ tableLabel: "T-4", customerName: "Ali" }));
    expect(layout.meta.orderLine).toBe("Order #7 · Table T-4");
    expect(layout.meta.customerLine).toBe("Ali");
  });
});

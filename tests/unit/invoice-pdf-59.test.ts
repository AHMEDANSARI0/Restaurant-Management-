import { describe, expect, it } from "vitest";
import { buildInvoiceLayout, type InvoiceInput } from "@/lib/print/pdf-layout";
import { invoiceFileName, renderInvoicePdf } from "@/lib/print/pdf-writer";

/**
 * Phase 59 — PDF writer.
 *
 * Yahan asli daawa ye hai: **ye file PDF hai**, matn ki tasveer nahi. Is liye test
 * bytes ko padhta hai: header, xref ke offsets (jo galat hon to Adobe file kholta
 * hi nahi), page count, aur `%%EOF`.
 */

function layout(overrides: Partial<InvoiceInput> = {}) {
  return buildInvoiceLayout({
    tenantName: "Karahi House",
    branchName: "Gulshan",
    invoiceNumber: "INV-20261201-0007",
    issuedAt: "2026-12-01T14:30:00.000Z",
    orderNumber: 7,
    currencySymbol: "Rs",
    currencyExponent: 2,
    lines: [
      { name: "Chicken Karahi", quantityMilli: 1000, unitPriceMinor: 125000, totalMinor: 125000 },
      { name: "Naan (2)", quantityMilli: 2000, unitPriceMinor: 2000, totalMinor: 4000 },
    ],
    subtotalMinor: 129000,
    discountMinor: 0,
    serviceChargeMinor: 0,
    taxMinor: 0,
    totalMinor: 129000,
    paidMinor: 129000,
    ...overrides,
  });
}

function bytesOf(text: string): Buffer {
  return Buffer.from(text, "latin1");
}

describe("renderInvoicePdf", () => {
  it("asli PDF hai: header, xref, trailer, %%EOF", () => {
    const pdf = renderInvoicePdf(layout());
    expect(pdf.text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf.text).toContain("/Type /Catalog");
    expect(pdf.text).toContain("/Type /Pages");
    expect(pdf.text).toContain("xref");
    expect(pdf.text).toContain("trailer");
    expect(pdf.text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(pdf.pages).toBe(1);
    expect(pdf.bytes).toBeGreaterThan(1000);
    expect(bytesOf(pdf.text).length).toBe(pdf.bytes);
  });

  it("startxref asli byte offset deta hai (file wahin se padhi jati hai)", () => {
    const pdf = renderInvoicePdf(layout());
    const declared = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf.text)?.[1]);
    expect(Number.isFinite(declared)).toBe(true);
    // Us offset par bilkul "xref" likha hona chahiye.
    expect(pdf.text.slice(declared, declared + 4)).toBe("xref");
  });

  it("har object ka offset xref mein theek hai", () => {
    const pdf = renderInvoicePdf(layout());
    const xrefBlock = /xref\n0 (\d+)\n([\s\S]*?)trailer/.exec(pdf.text);
    expect(xrefBlock).toBeTruthy();
    const count = Number(xrefBlock?.[1]);
    const rows = (xrefBlock?.[2] ?? "").trim().split("\n").slice(1); // pehli row free object
    expect(rows).toHaveLength(count - 1);
    rows.forEach((row, index) => {
      const offset = Number(row.slice(0, 10));
      expect(pdf.text.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`);
    });
  });

  it("page count /Count aur /Kids se match karta hai", () => {
    const lines = Array.from({ length: 31 }, (_, index) => ({
      name: `Item ${index + 1}`,
      quantityMilli: 1000,
      unitPriceMinor: 1000,
      totalMinor: 1000,
    }));
    const pdf = renderInvoicePdf(layout({ lines, subtotalMinor: 31000, totalMinor: 31000, paidMinor: 31000 }));
    expect(pdf.pages).toBe(2);
    expect(pdf.text).toContain("/Count 2");
    expect(pdf.text).toMatch(/\/Kids \[5 0 R 7 0 R\]/);
  });

  it("A5 par MediaBox chhota hota hai", () => {
    const a4 = renderInvoicePdf(layout());
    const a5 = renderInvoicePdf(layout({ pageSize: "A5" }));
    expect(a4.text).toContain("/MediaBox [0 0 595 842]");
    expect(a5.text).toContain("/MediaBox [0 0 420 595]");
  });

  it("invoice number aur paisa PDF ke andar likha hai", () => {
    const pdf = renderInvoicePdf(layout());
    expect(pdf.text).toContain("INV-20261201-0007");
    expect(pdf.text).toContain("Rs 1,290.00");
    expect(pdf.text).toContain("Karahi House");
  });

  it("bracket wale naam PDF ko nahi torte (escape)", () => {
    const pdf = renderInvoicePdf(
      layout({
        lines: [{ name: "Naan (2 pcs) \\ special", quantityMilli: 1000, unitPriceMinor: 5000, totalMinor: 5000 }],
        subtotalMinor: 5000,
        totalMinor: 5000,
        paidMinor: 5000,
      }),
    );
    // Escape ke baghair ye `)` stream band kar deta aur file kharab hoti.
    expect(pdf.text).toContain("\\(2 pcs\\)");
    expect(pdf.text).toContain("\\\\");
    // stream aur endstream ki tadaad barabar (koi toota stream nahi).
    const streams = pdf.text.match(/\nstream\n/g)?.length ?? 0;
    const ends = pdf.text.match(/\nendstream/g)?.length ?? 0;
    expect(streams).toBe(ends);
  });

  it("Urdu text PDF se hata diya jata hai (font nahi likh sakta)", () => {
    const pdf = renderInvoicePdf(
      layout({
        lines: [{ name: "چکن کڑاہی", quantityMilli: 1000, unitPriceMinor: 1000, totalMinor: 1000 }],
      }),
    );
    // Latin1 mein sirf ASCII — Urdu bytes nahi.
    expect(/[^\x00-\x7F]/.test(pdf.text)).toBe(false);
    expect(pdf.text).toContain("1 x");
  });
});

describe("invoiceFileName", () => {
  it("safe file naam deta hai", () => {
    expect(invoiceFileName("INV-20261201-0007")).toBe("invoice-INV-20261201-0007.pdf");
    expect(invoiceFileName("INV/2026 1201")).toBe("invoice-INV-2026-1201.pdf");
    expect(invoiceFileName("")).toBe("invoice-draft.pdf");
  });
});

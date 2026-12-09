import { describe, expect, it } from "vitest";
import { businessDateFromInvoice, invoiceNumberFor } from "@/lib/print/invoice-number";

/**
 * Phase 59 — invoice number.
 *
 * Niyam: number **stable** hona chahiye (dobara kholne par wahi), order aur din
 * se banna chahiye, aur fiscal gapless number (Phase 55) ko chhedna nahi chahiye.
 */

describe("invoiceNumberFor", () => {
  it("INV-YYYYMMDD-NNNN deta hai", () => {
    expect(invoiceNumberFor("2026-12-01", 7)).toBe("INV-20261201-0007");
    expect(invoiceNumberFor("2026-12-01", 1234)).toBe("INV-20261201-1234");
  });

  it("order number 4 digit se bara ho to bhi poora aata hai", () => {
    expect(invoiceNumberFor("2026-12-01", 12345)).toBe("INV-20261201-12345");
  });

  it("ek hi order par dobara chalane se number wahi rehta hai", () => {
    const first = invoiceNumberFor("2026-12-01", 42);
    const second = invoiceNumberFor("2026-12-01", 42);
    expect(first).toBe(second);
  });

  it("ISO timestamp bhi qabool karta hai (sirf din leta hai)", () => {
    expect(invoiceNumberFor("2026-12-01T23:45:00.000Z", 3)).toBe("INV-20261201-0003");
  });

  it("order 0/negative par bhi toota hua number nahi deta", () => {
    expect(invoiceNumberFor("2026-12-01", 0)).toBe("INV-20261201-0001");
    expect(invoiceNumberFor("2026-12-01", -5)).toBe("INV-20261201-0001");
  });
});

describe("businessDateFromInvoice", () => {
  it("number se din wapas nikalta hai (round trip)", () => {
    const number = invoiceNumberFor("2026-03-09", 88);
    expect(businessDateFromInvoice(number)).toBe("2026-03-09");
  });

  it("ghalat format par null (jhoota din nahi banata)", () => {
    expect(businessDateFromInvoice("INV-2026-03-09-88")).toBeNull();
    expect(businessDateFromInvoice("random")).toBeNull();
    expect(businessDateFromInvoice("")).toBeNull();
  });
});

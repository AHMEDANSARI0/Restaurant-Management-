import { describe, expect, it } from "vitest";
import { buildKot, buildReceipt } from "@/lib/print/escpos";

/**
 * Phase 60 — Urdu naam ka snapshot printer tak pahunchta hai.
 *
 * Masla jo Phase 58 ke baad bacha tha: escpos Urdu support (`nameUr`) mojood tha,
 * magar `order_items.name_ur` kisi route se pass hi nahi hota tha — yani Urdu receipt
 * ka wada kaaghaz par kabhi nahi utra. Ab snapshot DB se aata hai (migration 0062) aur
 * yahan tak.
 *
 * Niyam:
 *   - printer pc864 + language ur + Urdu naam mojood → Urdu bytes (raw, ASCII se nahi guzarte)
 *   - warna roman (English) naam — galat bytes par printer "?????" chhaapta hai
 */

const receipt = {
  restaurantName: "Karahi House",
  branchName: "Gulshan",
  orderNumber: 41,
  createdAt: "2026-12-01T19:30:00.000Z",
  currencySymbol: "Rs",
  lines: [
    { name: "Chicken Karahi (Half)", nameUr: "چکن کڑاہی", quantityMilli: 1000, totalMinor: 120000 },
    { name: "Tandoori Naan", nameUr: null, quantityMilli: 2000, totalMinor: 6000 },
  ],
  subtotalMinor: 126000,
  discountMinor: 0,
  serviceChargeMinor: 0,
  taxMinor: 0,
  totalMinor: 126000,
  paidMinor: 126000,
  footer: null,
};

const kot = {
  restaurantName: "Karahi House",
  orderNumber: 41,
  createdAt: "2026-12-01T19:30:00.000Z",
  lines: [
    { name: "Chicken Karahi (Half)", nameUr: "چکن کڑاہی", quantityMilli: 1000, modifiers: [], notes: null },
  ],
};

function hasArabicBytes(text: string): boolean {
  // Urdu (Arabic block) ka koi byte mojood hai?
  return [...text].some((char) => {
    const code = char.charCodeAt(0);
    return code >= 0x0600 && code <= 0x06ff;
  });
}

describe("receipt — Urdu snapshot", () => {
  it("pc864 + ur par Urdu naam chhapta hai (roman nahi)", () => {
    const bytes = buildReceipt({ ...receipt, language: "ur", support: "pc864" });
    expect(hasArabicBytes(bytes)).toBe(true);
    expect(bytes).toContain("چکن کڑاہی");
    // Jo line Urdu nahi (Naan), wo roman hi rehti hai.
    expect(bytes).toContain("Tandoori Naan");
  });

  it("pc437 printer par Urdu nahi — English naam jata hai", () => {
    const bytes = buildReceipt({ ...receipt, language: "ur", support: "pc437" });
    expect(hasArabicBytes(bytes)).toBe(false);
    expect(bytes).toContain("Chicken Karahi");
  });

  it("language en par Urdu bhejne ki koshish nahi hoti", () => {
    const bytes = buildReceipt({ ...receipt, language: "en", support: "pc864" });
    expect(hasArabicBytes(bytes)).toBe(false);
  });

  it("purane order (name_ur null) par bhi kuch nahi tootta", () => {
    const bytes = buildReceipt({
      ...receipt,
      lines: [{ name: "Chicken Karahi (Half)", nameUr: null, quantityMilli: 1000, totalMinor: 120000 }],
      language: "ur",
      support: "pc864",
    });
    expect(hasArabicBytes(bytes)).toBe(false);
    expect(bytes).toContain("Chicken Karahi");
  });
});

describe("KOT — Urdu snapshot", () => {
  it("kitchen printer pc864 par Urdu naam", () => {
    const bytes = buildKot({ ...kot, language: "ur", support: "pc864" });
    expect(bytes).toContain("چکن کڑاہی");
    expect(hasArabicBytes(bytes)).toBe(true);
  });

  it("pc437 par KOT roman (kitchen ko wazeh parhne wala naam)", () => {
    const bytes = buildKot({ ...kot, language: "ur", support: "pc437" });
    expect(hasArabicBytes(bytes)).toBe(false);
    expect(bytes).toContain("Chicken Karahi");
  });

  it("course ka label Urdu line ke saath bhi aata hai", () => {
    const bytes = buildKot({
      ...kot,
      lines: [
        {
          name: "Chicken Karahi (Half)",
          nameUr: "چکن کڑاہی",
          quantityMilli: 1000,
          modifiers: [],
          notes: null,
          course: 2,
          held: true,
        },
      ],
      language: "ur",
      support: "pc864",
    });
    expect(bytes).toContain("C2");
    expect(bytes).toContain("hold");
  });
});

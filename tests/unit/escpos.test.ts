import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  RECEIPT_WIDTH,
  buildKot,
  buildReceipt,
  moneyText,
  padBetween,
  toAscii,
  toBase64,
  wrapText,
} from "../../apps/web/lib/print/escpos";

/**
 * Phase 36 — ESC/POS direct print.
 *
 * Printer sirf bytes samajhta hai: init (`ESC @`), align, bold, cut (`GS V`).
 * Urdu harf printer par nahi chhapte — is liye ASCII folding zaroori hai.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

// \x1b = ESC, \x1d = GS
const ESC = "\x1b";
const GS = "\x1d";

const receipt = {
  restaurantName: "Al-Madina Restaurant",
  branchName: "Gulshan",
  orderNumber: 104,
  tableLabel: "T5",
  createdAt: "2026-12-01T12:30:00.000Z",
  currencySymbol: "Rs",
  lines: [
    { name: "Chicken Biryani", quantityMilli: 2000, totalMinor: 90000 },
    { name: "Chai", quantityMilli: 1000, totalMinor: 5000 },
  ],
  subtotalMinor: 95000,
  discountMinor: 5000,
  serviceChargeMinor: 0,
  taxMinor: 12414,
  totalMinor: 102414,
  paidMinor: 102414,
  footer: "Shukriya",
  openDrawer: true,
};

const kot = {
  restaurantName: "Al-Madina Restaurant",
  orderNumber: 104,
  tableLabel: "T5",
  createdAt: "2026-12-01T12:30:00.000Z",
  lines: [
    { name: "Chicken Biryani", quantityMilli: 2000, modifiers: ["Extra raita"], notes: null, course: 1 },
    { name: "Kheer", quantityMilli: 1000, modifiers: [], notes: "thanda", course: 2, held: true },
  ],
  notes: "Guest allergic to nuts",
};

describe("text ko printer ke qabil banana", () => {
  it("Urdu harf nikal jate hain (printer par kachra nahi)", () => {
    expect(toAscii("چکن کڑاہی")).toBe("");
    expect(toAscii("Chai چائے")).toBe("Chai");
  });

  it("dashes aur quotes ASCII ban jate hain", () => {
    expect(toAscii("A—B · C")).toBe("A-B - C");
    expect(toAscii("“hello”")).toBe('"hello"');
  });

  it("width par tor deta hai, lafz poora rehta hai", () => {
    const lines = wrapText("Chicken biryani with extra raita and salad on the side", 20);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(20);
    expect(lines.join(" ")).toBe("Chicken biryani with extra raita and salad on the side");
  });

  it("bohat lamba lafz bhi tor deta hai", () => {
    const lines = wrapText("x".repeat(30), 10);
    expect(lines).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(10)]);
  });

  it("do column — naam baya'n, raqam daaya'n, kul 42", () => {
    const row = padBetween("Chicken Biryani", "Rs 900.00");
    expect(row.length).toBe(RECEIPT_WIDTH);
    expect(row.startsWith("Chicken Biryani")).toBe(true);
    expect(row.endsWith("Rs 900.00")).toBe(true);
  });

  it("raqam comma ke saath, minus alag", () => {
    expect(moneyText(102414)).toBe("Rs 1,024.14");
    expect(moneyText(5000)).toBe("Rs 50.00");
    expect(moneyText(-5000)).toBe("-Rs 50.00");
    expect(moneyText(0)).toBe("Rs 0.00");
  });
});

describe("receipt ke bytes", () => {
  const bytes = buildReceipt(receipt);

  it("init, charset aur cut commands mojood", () => {
    expect(bytes.startsWith(`${ESC}@`)).toBe(true);
    expect(bytes).toContain(`${ESC}t\x00`);
    expect(bytes).toContain(`${GS}V\x41\x03`);
  });

  it("restaurant, order aur table chhapte hain", () => {
    expect(bytes).toContain("Al-Madina Restaurant");
    expect(bytes).toContain("Order #104");
    expect(bytes).toContain("Table T5");
    expect(bytes).toContain("Chicken Biryani");
  });

  it("quantity aur raqam dono lines par", () => {
    expect(bytes).toContain("2 x Chicken Biryani");
    expect(bytes).toContain("Rs 900.00");
    expect(bytes).toContain("Rs 50.00");
  });

  it("total bara font (double) aur bold", () => {
    const index = bytes.indexOf("TOTAL");
    expect(index).toBeGreaterThan(0);
    // double: GS ! 0x11
    expect(bytes.slice(0, index)).toContain(`${GS}!\x11`);
    expect(bytes).toContain(`${ESC}E\x01`);
  });

  it("discount, tax, paid aur footer", () => {
    expect(bytes).toContain("Discount");
    expect(bytes).toContain("Tax");
    expect(bytes).toContain("Paid");
    expect(bytes).toContain("Shukriya");
  });

  it("cash drawer command sirf jab kaha jaye", () => {
    expect(bytes).toContain(`${ESC}p\x00\x19\xfa`);
    expect(buildReceipt({ ...receipt, openDrawer: false })).not.toContain(`${ESC}p\x00\x19\xfa`);
  });

  it("khali lines par crash nahi", () => {
    const empty = buildReceipt({ ...receipt, lines: [], footer: null });
    expect(empty).toContain("TOTAL");
    expect(empty).toContain("Thank you");
  });

  it("base64 mein badal jata hai (agent ko isi shakl mein jata hai)", () => {
    const encoded = toBase64(bytes);
    expect(Buffer.from(encoded, "base64").toString("latin1")).toBe(bytes);
  });
});

describe("KOT ke bytes", () => {
  it("KITCHEN, order aur table", () => {
    const bytes = buildKot(kot);
    expect(bytes).toContain("KITCHEN");
    expect(bytes).toContain("Order #104");
    expect(bytes).toContain("Table T5");
  });

  it("modifiers aur notes neeche indent se", () => {
    const bytes = buildKot(kot);
    expect(bytes).toContain("+ Extra raita");
    expect(bytes).toContain("* thanda");
    expect(bytes).toContain("Guest allergic to nuts");
  });

  it("course ka nishan aur hold", () => {
    const bytes = buildKot(kot);
    expect(bytes).toContain("[C2 hold]");
  });

  it("courseOnly se sirf wohi course chhapta hai", () => {
    const bytes = buildKot({ ...kot, courseOnly: 2 });
    expect(bytes).toContain("Kheer");
    expect(bytes).not.toContain("Chicken Biryani");
  });

  it("KOT par paisa nahi hota", () => {
    expect(buildKot(kot)).not.toContain("TOTAL");
  });
});

describe("agent aur API", () => {
  const agent = read("scripts/print-agent.mjs");

  it("agent sirf localhost sunti hai aur port 9100 bolti hai", () => {
    expect(agent).toContain('listen(PORT, "127.0.0.1"');
    expect(agent).toContain("9100");
    expect(agent).toContain("parsePrinter");
  });

  it("network, windows share aur device — teenon", () => {
    expect(agent).toContain("network");
    expect(agent).toContain("windows-share");
    expect(agent).toContain('"cmd"');
    expect(agent).toContain("/dev/");
  });

  it("koi npm package nahi (node builtin se chalti hai)", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string> };
    const deps = Object.keys(pkg.dependencies ?? {}).join(" ");
    for (const banned of ["serialport", "escpos", "node-thermal"]) {
      expect(deps, banned).not.toContain(banned);
    }
    expect(read("package.json")).toContain('"print:agent"');
  });

  it("API session ke baghair print nahi karti", () => {
    const route = read("apps/web/app/api/print/escpos/route.ts");
    expect(route).toContain("PIN_SESSION_COOKIE");
    expect(route).toContain("loadOrderDocument");
    expect(route).toContain("agent_offline");
  });

  it("POS aur KDS par direct print button hai", () => {
    expect(read("apps/web/components/pos/payment-sheet.tsx")).toContain("/api/print/escpos");
    expect(read("apps/web/components/kds/kds-board.tsx")).toContain('kind: "kot"');
  });
});

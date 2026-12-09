/**
 * Phase 36 — ESC/POS bytes (thermal printer, browser ke baghair).
 *
 * Kitchen aur counter par jo 80mm printer hota hai (Epson TM-T88, Xprinter,
 * generic "POS-80") woh ESC/POS commands samajhta hai. Yahan hum sirf **bytes**
 * banate hain — printer tak pohanchna local agent ka kaam hai (`scripts/print-agent.mjs`).
 *
 * Ahem: printer ASCII/CP437 hi samajhta hai, is liye Urdu text `toAscii` se guzar
 * kar Latin ban jata hai (warna printer par kachra aata hai).
 */

export const ESC = "\x1b";
export const GS = "\x1d";

/** 80mm kaghaz, font A — 42 columns. */
export const RECEIPT_WIDTH = 42;

import { pickReceiptText } from "./rtl";

export type Align = "left" | "center" | "right";

export type PrintLine = {
  text: string;
  align?: Align;
  bold?: boolean;
  /** Bara font (total ke liye). */
  double?: boolean;
  /**
   * Phase 58 — `raw` = text ko ASCII mein na badlein (Urdu bytes jaise hain waise
   * jayein). Sirf tab set hota hai jab printer ka codepage 864 ho.
   */
  raw?: boolean;
};

export type ReceiptInput = {
  restaurantName: string;
  branchName: string;
  orderNumber: number;
  tableLabel?: string | null;
  createdAt: string;
  currencySymbol: string;
  lines: { name: string; nameUr?: string | null; quantityMilli: number; totalMinor: number }[];
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  changeMinor?: number;
  footer?: string | null;
  openDrawer?: boolean;
  /** Phase 58 — receipt ki zubaan (urdu support sirf pc864 printer par). */
  language?: "en" | "ur";
  support?: "pc437" | "pc864";
  footerUr?: string | null;
};

export type KotInput = {
  restaurantName: string;
  orderNumber: number;
  tableLabel?: string | null;
  createdAt: string;
  lines: {
    name: string;
    /** Phase 60 — Urdu naam ka snapshot (kitchen par Urdu chhapti hai). */
    nameUr?: string | null;
    quantityMilli: number;
    modifiers?: string[];
    notes?: string | null;
    course?: number;
    held?: boolean;
  }[];
  notes?: string | null;
  /** Sirf ye course print karein (Fire course ke waqt). */
  courseOnly?: number | null;
  /** Phase 60 — KOT ki zubaan aur printer ka charset (receipt ki tarah). */
  language?: "en" | "ur";
  support?: "pc437" | "pc864";
};

/**
 * Urdu/Arabic harf printer par nahi chhapte. Latin mein jitna ho sake rakhein,
 * baqi hata dein — kachra dikhane se behtar hai saaf text.
 */
export function toAscii(text: string): string {
  return text
    .replace(/[\u00B7\u2014\u2013]/g, "-") // · — –
    .replace(/[\u201C\u201D]/g, '"') // smart double quotes
    .replace(/[\u2018\u2019]/g, "'") // smart single quotes
    .replace(/\u2026/g, "...") // ellipsis
    // eslint-disable-next-line no-control-regex
    .replace(/[^\x20-\x7E\n]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Text ko width par tor dein (poora lafz neeche). */
export function wrapText(text: string, width = RECEIPT_WIDTH): string[] {
  const clean = toAscii(text);
  if (clean.length <= width) return clean.length > 0 ? [clean] : [];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > width) {
      if (current) lines.push(current);
      for (let index = 0; index < word.length; index += width) {
        lines.push(word.slice(index, index + width));
      }
      current = "";
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= width) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

/** Do column — baya'n naam, daaya'n raqam. */
export function padBetween(left: string, right: string, width = RECEIPT_WIDTH): string {
  const a = toAscii(left);
  const b = toAscii(right);
  if (a.length + b.length + 1 > width) {
    const room = Math.max(0, width - b.length - 1);
    return `${a.slice(0, room)} ${b}`;
  }
  return `${a}${" ".repeat(width - a.length - b.length)}${b}`;
}

/** Rs 1,250.00 — bina Expo ke (printer ke liye sada text). */
export function moneyText(minor: number, exponent = 2, symbol = "Rs"): string {
  const negative = minor < 0;
  const absolute = Math.abs(Math.round(minor));
  const unit = 10 ** exponent;

  const whole = Math.floor(absolute / unit).toString();
  const fraction = exponent > 0 ? (absolute % unit).toString().padStart(exponent, "0") : "";

  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${symbol} ${grouped}${fraction ? `.${fraction}` : ""}`;
}

function qtyText(quantityMilli: number): string {
  return (quantityMilli / 1000).toString().replace(/\.0$/, "");
}

/** Ek line ko ESC/POS commands mein badlein. */
export function lineBytes(line: PrintLine): string {
  const align = line.align === "center" ? 1 : line.align === "right" ? 2 : 0;
  let out = `${ESC}a${String.fromCharCode(align)}`;
  if (line.bold) out += `${ESC}E\x01`;
  if (line.double) out += `${GS}!\x11`;

  // Phase 58 — `raw` lines (Urdu, codepage 864) jaise hain waise jate hain.
  out += `${line.text}\n`;

  if (line.double) out += `${GS}!\x00`;
  if (line.bold) out += `${ESC}E\x00`;
  out += `${ESC}a\x00`;
  return out;
}

/** Poora receipt — bytes (latin1 string). */
export function buildReceipt(input: ReceiptInput, width = RECEIPT_WIDTH): string {
  const rule = "-".repeat(width);
  const parts: string[] = [`${ESC}@`]; // init
  // Phase 58 — pc864 (Arabic/Urdu) printer par PC437 set karna urdu bytes ko
  // khaa jata hai, is liye code page sirf Latin printers par set hota hai.
  if ((input.support ?? "pc437") !== "pc864") parts.push(`${ESC}t\x00`);

  const add = (line: PrintLine) => parts.push(lineBytes(line));

  add({ text: input.restaurantName, align: "center", bold: true, double: true });
  add({ text: `${input.branchName}`, align: "center" });

  const when = new Date(input.createdAt);
  const stamp = Number.isNaN(when.getTime())
    ? input.createdAt
    : `${when.toISOString().slice(0, 10)} ${when.toISOString().slice(11, 16)}`;
  add({ text: stamp, align: "center" });
  add({ text: rule });

  add({
    text: padBetween(
      `Order #${input.orderNumber}`,
      input.tableLabel ? `Table ${input.tableLabel}` : "Takeaway",
      width,
    ),
    bold: true,
  });
  add({ text: rule });

  const language = input.language ?? "en";
  const support = input.support ?? "pc437";

  for (const line of input.lines) {
    const amount = moneyText(line.totalMinor, 2, input.currencySymbol);
    const picked = pickReceiptText(
      {
        en: `${qtyText(line.quantityMilli)} x ${line.name}`,
        ur: line.nameUr ? `${qtyText(line.quantityMilli)} x ${line.nameUr}` : null,
      },
      { language, support },
    );

    if (picked.hasUrdu) {
      // Urdu line: printer right-aligned + raw bytes (toAscii se guzarna mana hai).
      add({ text: picked.text, align: "right", raw: true });
      add({ text: amount, align: "right" });
      continue;
    }

    for (const [index, row] of wrapText(padBetween(picked.text, amount, width), width).entries()) {
      add({ text: row, align: index === 0 ? "left" : "right" });
    }
  }

  add({ text: rule });
  add({ text: padBetween("Subtotal", moneyText(input.subtotalMinor, 2, input.currencySymbol), width) });
  if (input.discountMinor > 0) {
    add({ text: padBetween("Discount", moneyText(-input.discountMinor, 2, input.currencySymbol), width) });
  }
  if (input.serviceChargeMinor > 0) {
    add({
      text: padBetween("Service", moneyText(input.serviceChargeMinor, 2, input.currencySymbol), width),
    });
  }
  if (input.taxMinor > 0) {
    add({ text: padBetween("Tax", moneyText(input.taxMinor, 2, input.currencySymbol), width) });
  }

  add({ text: rule });
  add({
    text: padBetween("TOTAL", moneyText(input.totalMinor, 2, input.currencySymbol), width),
    bold: true,
    double: true,
  });
  add({ text: rule });

  add({ text: padBetween("Paid", moneyText(input.paidMinor, 2, input.currencySymbol), width) });
  if ((input.changeMinor ?? 0) > 0) {
    add({ text: padBetween("Change", moneyText(input.changeMinor ?? 0, 2, input.currencySymbol), width) });
  }

  add({ text: "" });
  const footerLine = pickReceiptText(
    { en: input.footer || "Thank you", ur: input.footerUr ?? null },
    { language, support },
  );
  add({
    text: footerLine.hasUrdu ? footerLine.text : toAscii(footerLine.text),
    align: "center",
    raw: footerLine.hasUrdu,
  });
  add({ text: "" });
  add({ text: "" });

  if (input.openDrawer) parts.push(`${ESC}p\x00\x19\xfa`);
  parts.push(`${GS}V\x41\x03`); // cut (partial, 3 lines feed)

  return parts.join("");
}

/** Kitchen ticket (KOT) — kursi ka kaam, paisa nahi. */
export function buildKot(input: KotInput, width = RECEIPT_WIDTH): string {
  const rule = "=".repeat(width);
  const parts: string[] = [`${ESC}@`, `${ESC}t\x00`];
  const add = (line: PrintLine) => parts.push(lineBytes(line));

  add({ text: "KITCHEN", align: "center", bold: true, double: true });
  add({ text: input.restaurantName, align: "center" });
  add({ text: rule });

  const when = new Date(input.createdAt);
  const stamp = Number.isNaN(when.getTime())
    ? input.createdAt
    : `${when.toISOString().slice(11, 16)}`;
  add({
    text: padBetween(`Order #${input.orderNumber}`, stamp, width),
    bold: true,
  });
  if (input.tableLabel) add({ text: `Table ${toAscii(input.tableLabel)}`, bold: true });
  add({ text: rule });

  const kotLanguage = input.language ?? "en";
  const kotSupport = input.support ?? "pc437";

  for (const line of input.lines) {
    if (input.courseOnly && (line.course ?? 1) !== input.courseOnly) continue;

    const course = line.course && line.course > 1 ? ` [C${line.course}${line.held ? " hold" : ""}]` : "";
    const picked = pickReceiptText(
      {
        en: `${qtyText(line.quantityMilli)} x ${line.name}${course}`,
        ur: line.nameUr ? `${qtyText(line.quantityMilli)} x ${line.nameUr}${course}` : null,
      },
      { language: kotLanguage, support: kotSupport },
    );

    if (picked.hasUrdu) {
      // Urdu bytes ko ASCII mein na badlein — printer (pc864) khud shape karta hai.
      add({ text: picked.text, raw: true, bold: true });
      continue;
    }

    add({ text: `${qtyText(line.quantityMilli)} x ${toAscii(line.name)}${course}`, bold: true });

    for (const modifier of line.modifiers ?? []) {
      add({ text: `   + ${toAscii(modifier)}` });
    }
    if (line.notes) {
      add({ text: `   * ${toAscii(line.notes)}` });
    }
  }

  if (input.notes) {
    add({ text: rule });
    add({ text: toAscii(input.notes) });
  }

  add({ text: rule });
  add({ text: "" });
  add({ text: "" });
  parts.push(`${GS}V\x41\x03`);

  return parts.join("");
}

/** Bytes ko base64 (agent ko bhejne ke liye). */
export function toBase64(bytes: string): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes, "latin1").toString("base64");
  // Browser fallback (tests/Node ke baghair)
  return btoa(bytes);
}

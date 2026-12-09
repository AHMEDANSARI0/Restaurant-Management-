/**
 * Phase 58 — RTL / Urdu receipts (pure).
 *
 * Sach pehle: ESC/POS printer Urdu **khud shape nahi karta**. Jo cheezein asal
 * mein kaam karti hain:
 *   1. Printer ka codepage 864 (Arabic) set karna — tab Urdu letters ke bytes
 *      jaate hain.
 *   2. Line ko right-aligned karna (`ESC a 2`).
 *   3. Jo printer 864 support nahi karta (bohat se saste 58mm printers), un par
 *      Urdu **roman** mein jata hai — is liye `pickReceiptText` dono deta hai.
 *
 * Yahan har line ke liye faisla hota hai: Urdu line hai? alignment kya? aur agar
 * printer Urdu nahi janta to kya likhna hai. Byte-level ESC/POS `escpos.ts` mein
 * jata hai.
 */

export type ReceiptLanguage = "en" | "ur";

export type ReceiptLine = {
  /** English text (hamesha hota hai). */
  en: string;
  /** Urdu text (ho sakta hai). */
  ur?: string | null;
  align?: "left" | "center" | "right";
  bold?: boolean;
  /** Double-width heading (shop ka naam). */
  big?: boolean;
  rule?: boolean;
};

export type PrinterTextSupport = "pc864" | "pc437";

/** ESC/POS alignment bytes. */
export function alignBytes(align: "left" | "center" | "right"): number[] {
  const n = align === "center" ? 1 : align === "right" ? 2 : 0;
  return [27, 97, n];
}

/** Urdu text detect (Arabic block + presentation forms). */
export function isUrduText(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

/**
 * Line ka text chunna:
 *   - printer pc864 + language ur  -> Urdu (agar mojood)
 *   - warna English (roman) — kyunke galat bytes par printer "?????" chhaapta hai
 * `hasUrdu` batata hai ke line Urdu script mein jayegi (UI/tests ke liye).
 */
export function pickReceiptText(
  line: ReceiptLine,
  options: { language: ReceiptLanguage; support: PrinterTextSupport },
): { text: string; hasUrdu: boolean } {
  const urdu = (line.ur ?? "").trim();
  const useUrdu = options.language === "ur" && urdu.length > 0 && options.support === "pc864";

  return useUrdu ? { text: urdu, hasUrdu: true } : { text: line.en, hasUrdu: false };
}

/** Urdu line right-aligned, English line apne align par. */
export function lineAlign(line: ReceiptLine, hasUrdu: boolean): "left" | "center" | "right" {
  if (hasUrdu) return "right";
  return line.align ?? "left";
}

/** 32 characters (58mm) ya 42 (80mm) — Urdu characters double width lete hain. */
export function lineWidth(paper: "58mm" | "80mm" | "label40x30"): number {
  if (paper === "58mm") return 32;
  if (paper === "label40x30") return 24;
  return 42;
}

/**
 * Rule line: paper ke hisaab se `-` se bharna. Urdu line ke liye bhi same.
 * (Text wrap: Urdu words ko todna ghalat lagta hai, is liye word-wise wrap.)
 */
export function wrapLine(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (current.length === 0) {
      current = word;
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/** Receipt ka language setting se (`receipt_language`), default en. */
export function receiptLanguage(value: unknown): ReceiptLanguage {
  return value === "ur" ? "ur" : "en";
}

/**
 * ASCII fallback: agar printer Urdu nahi janta aur Urdu hi likhna ho to
 * transliterate na karein — English line hi bhejein (jhoota Urdu na ho).
 */
export function safeFallback(line: ReceiptLine, support: PrinterTextSupport): ReceiptLine {
  if (support === "pc864") return line;
  return { ...line, ur: null };
}

/** Test/print preview ke liye: poora receipt text (Urdu lines jahan laagu hon). */
export function renderPlainText(
  lines: ReceiptLine[],
  options: { language: ReceiptLanguage; support: PrinterTextSupport; paper: "58mm" | "80mm" | "label40x30" },
): string {
  const width = lineWidth(options.paper);
  const out: string[] = [];

  for (const line of lines) {
    const picked = pickReceiptText(safeFallback(line, options.support), options);
    const align = lineAlign(line, picked.hasUrdu);

    if (line.rule) {
      out.push("-".repeat(width));
      continue;
    }

    const wrapped = wrapLine(picked.text, width);
    for (const piece of wrapped) {
      out.push(align === "right" ? piece.padStart(width) : align === "center" ? piece.padStart(Math.floor((width + piece.length) / 2)) : piece);
    }
  }

  return out.join("\n");
}

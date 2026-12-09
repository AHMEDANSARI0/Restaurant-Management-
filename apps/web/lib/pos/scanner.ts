/**
 * Phase 58 — scanner / keyboard-first mode (pure state machine).
 *
 * Barcode scanner asal mein ek keyboard hai jo bohat tez type karta hai aur aakhir
 * mein Enter maarta hai. Is liye:
 *   - 30ms se kam gap ke characters = scanner (insaan itna tez nahi likhta)
 *   - 6+ characters = barcode
 *   - Enter/buffer flush par item POS ke cart mein
 *   - F2 = naya order, F4 = payment, Esc = close sheet (keyboard-first mode)
 *
 * Ye module sirf buffer/faisla rakhta hai — React se koi taluq nahi, is liye test
 * karna aasan aur behaviour tay hai.
 */

export const SCANNER_MAX_GAP_MS = 35;
export const SCANNER_MIN_LENGTH = 6;
/** Buffer 700ms tak Enter ke baghair reh jaye to dobara shuru. */
export const SCANNER_IDLE_RESET_MS = 700;

export type ScannerState = {
  buffer: string;
  lastKeyAt: number;
  /** Kitne keys scanner ki raftaar se aaye (statistics ke liye). */
  fastKeys: number;
};

export const EMPTY_SCANNER: ScannerState = { buffer: "", lastKeyAt: 0, fastKeys: 0 };

export type ScannerStep =
  | { kind: "buffering"; state: ScannerState }
  | { kind: "ignored"; state: ScannerState }
  | { kind: "scanned"; code: string; state: ScannerState };

/**
 * Ek key ka natija.
 * `printable` = 0-9/A-Z/- (barcode ke aam characters).
 */
export function feedScannerKey(
  state: ScannerState,
  key: string,
  now: number,
): ScannerStep {
  const idle = state.lastKeyAt > 0 && now - state.lastKeyAt > SCANNER_IDLE_RESET_MS;
  const base: ScannerState = idle ? { ...EMPTY_SCANNER, lastKeyAt: now } : state;

  if (key === "Enter" || key === "Tab") {
    const code = base.buffer.trim();
    if (code.length >= SCANNER_MIN_LENGTH) {
      return { kind: "scanned", code, state: { ...EMPTY_SCANNER, lastKeyAt: now } };
    }
    return { kind: "ignored", state: { ...EMPTY_SCANNER, lastKeyAt: now } };
  }

  if (!/^[0-9A-Za-z\-]$/.test(key)) {
    return { kind: "buffering", state: base };
  }

  const gap = base.lastKeyAt > 0 ? now - base.lastKeyAt : 0;
  const fast = gap > 0 && gap <= SCANNER_MAX_GAP_MS;

  // Insaan dheere type kar raha hai: buffer bekaar, naya shuru.
  const buffer = fast || base.buffer.length === 0 ? base.buffer + key.toUpperCase() : key.toUpperCase();

  return {
    kind: "buffering",
    state: {
      buffer: buffer.slice(-64),
      lastKeyAt: now,
      fastKeys: fast ? base.fastKeys + 1 : 0,
    },
  };
}

/** Kya buffer abhi scanner jaisa lag raha hai (UI hint ke liye). */
export function looksLikeScan(state: ScannerState): boolean {
  return state.buffer.length >= SCANNER_MIN_LENGTH && state.fastKeys >= SCANNER_MIN_LENGTH - 1;
}

/**
 * Keyboard shortcuts (keyboard-first mode). Browser ke apne shortcuts ko na
 * khayein: sirf F-keys aur Escape.
 */
export type PosShortcut =
  | "new_order"
  | "payment"
  | "search"
  | "close"
  | "hold"
  | "print_receipt"
  | null;

const SHORTCUTS: Record<string, PosShortcut> = {
  F2: "new_order",
  F4: "payment",
  F3: "search",
  Escape: "close",
  F6: "hold",
  F9: "print_receipt",
};

export function shortcutFor(key: string): PosShortcut {
  return SHORTCUTS[key] ?? null;
}

/** Search box mein type karte waqt shortcuts band (warna bill ka number kha jayega). */
export function shortcutsEnabled(target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return true;
  const tag = (target.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return false;
  if (target.isContentEditable) return false;
  return true;
}

/**
 * Scanner input ko item se milana: pehle SKU (barcode), phir item ka naam
 * exactly. Multiple match par **kuch na karein** (galat item se behtar hai
 * cashier khud chune).
 */
export function matchScannedItem<T extends { id: string; sku: string | null; name: string }>(
  items: T[],
  code: string,
): T | null {
  const clean = code.trim().toUpperCase();
  if (!clean) return null;

  const bySku = items.filter((item) => (item.sku ?? "").toUpperCase() === clean);
  if (bySku.length === 1) return bySku[0];
  if (bySku.length > 1) return null;

  const byName = items.filter((item) => item.name.toUpperCase() === clean);
  return byName.length === 1 ? byName[0] : null;
}

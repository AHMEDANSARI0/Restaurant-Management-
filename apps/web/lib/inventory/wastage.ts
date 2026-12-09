/**
 * Phase 60 — wastage log (pure).
 *
 * Kyun alag wajah (reason code): "Rs 40,000 zaya hua" se owner kuch nahi karta.
 * "Rs 30,000 fridge band hone se" se kuch karta hai. Is liye har wastage par wajah
 * lazmi hai — DB par bhi CHECK constraint hai (Phase 60 migration).
 */

export const WASTAGE_REASONS = [
  { code: "spoiled", label: "Spoiled", labelUr: "خراب ہو گیا", hint: "Spoiled by heat or fridge failure" },
  { code: "expired", label: "Expired", labelUr: "میعاد ختم", hint: "Date passed" },
  { code: "dropped", label: "Dropped or broken", labelUr: "گر گیا", hint: "Slipped from hand" },
  { code: "returned", label: "Customer returned", labelUr: "واپس آیا", hint: "Plate came back" },
  { code: "test", label: "Test or tasting", labelUr: "ٹیسٹ", hint: "New dish tried out" },
  { code: "other", label: "Other reason", labelUr: "دوسری وجہ", hint: "Write it in the note" },
] as const;

export type WastageReasonCode = (typeof WASTAGE_REASONS)[number]["code"];

const CODES = new Set<string>(WASTAGE_REASONS.map((reason) => reason.code));

export function isWastageReason(code: string): code is WastageReasonCode {
  return CODES.has(code);
}

export function wastageReasonLabel(code: string): string {
  return WASTAGE_REASONS.find((reason) => reason.code === code)?.label ?? "Other reason";
}

export function wastageReasonLabelUr(code: string): string {
  return WASTAGE_REASONS.find((reason) => reason.code === code)?.labelUr ?? "دوسری وجہ";
}

export type WastageEntry = {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantityMilli: number;
  valueMinor: number;
  reasonCode: string;
  createdAt: string;
  note?: string | null;
  /** Kaun likha (naam) — audit ke liye. */
  actorName?: string | null;
};

export type WastageTotals = {
  entries: number;
  quantityMilli: number;
  valueMinor: number;
  byReason: Array<{ reasonCode: string; label: string; entries: number; valueMinor: number }>;
  byIngredient: Array<{ ingredientId: string; name: string; unit: string; valueMinor: number; quantityMilli: number }>;
};

/** Wastage ki poori list se totals (din/ingredient/wajah) — pure. */
export function summarizeWastage(entries: readonly WastageEntry[]): WastageTotals {
  const byReason = new Map<string, { entries: number; valueMinor: number }>();
  const byIngredient = new Map<string, { name: string; unit: string; valueMinor: number; quantityMilli: number }>();
  let valueMinor = 0;
  let quantityMilli = 0;

  for (const entry of entries) {
    const value = Math.abs(entry.valueMinor);
    const qty = Math.abs(entry.quantityMilli);
    valueMinor += value;
    quantityMilli += qty;

    const reason = byReason.get(entry.reasonCode) ?? { entries: 0, valueMinor: 0 };
    byReason.set(entry.reasonCode, { entries: reason.entries + 1, valueMinor: reason.valueMinor + value });

    const ingredient = byIngredient.get(entry.ingredientId) ?? {
      name: entry.ingredientName,
      unit: entry.unit,
      valueMinor: 0,
      quantityMilli: 0,
    };
    byIngredient.set(entry.ingredientId, {
      ...ingredient,
      valueMinor: ingredient.valueMinor + value,
      quantityMilli: ingredient.quantityMilli + qty,
    });
  }

  return {
    entries: entries.length,
    quantityMilli,
    valueMinor,
    byReason: [...byReason.entries()]
      .map(([reasonCode, totals]) => ({
        reasonCode,
        label: wastageReasonLabel(reasonCode),
        entries: totals.entries,
        valueMinor: totals.valueMinor,
      }))
      .sort((a, b) => b.valueMinor - a.valueMinor),
    byIngredient: [...byIngredient.entries()]
      .map(([ingredientId, totals]) => ({ ingredientId, ...totals }))
      .sort((a, b) => b.valueMinor - a.valueMinor),
  };
}

export type WastageValidation = { ok: true; quantityMilli: number; reasonCode: WastageReasonCode } | { ok: false; error: string };

/**
 * Form ka check (server action isi ko use karta hai — UI aur server ek hi niyam).
 * `quantity` "1.5" (kg/L) ya "250" (g/ml) — unit ke hisaab se.
 */
export function validateWastage(input: {
  quantity: string;
  unit: string;
  reasonCode: string;
  note?: string | null;
}): WastageValidation {
  const raw = input.quantity.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
    return { ok: false, error: "invalid-quantity" };
  }

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: "invalid-quantity" };

  // Form ka label "kg / L / pcs" hai (Phase 60 fix): 1.5 kg = 1,500,000 milli,
  // piece par ginti (3 pcs = 3000 milli).
  const quantityMilli = Math.round(value * (input.unit === "piece" ? 1000 : 1_000_000));
  if (quantityMilli <= 0) return { ok: false, error: "invalid-quantity" };
  if (quantityMilli > 5_000_000_000) return { ok: false, error: "too-large" };

  if (!isWastageReason(input.reasonCode)) return { ok: false, error: "invalid-reason" };

  const note = (input.note ?? "").trim();
  if (input.reasonCode === "other" && note.length < 3) {
    return { ok: false, error: "note-required" };
  }
  if (note.length > 200) return { ok: false, error: "note-too-long" };

  return { ok: true, quantityMilli, reasonCode: input.reasonCode };
}

/**
 * "Is mahine pichle mahine se kitna zyada zaya hua" — owner ka asli sawal.
 * Percentage change (bps) se, aur agar pehle 0 tha to null (infinity nahi dikhate).
 */
export function wastageTrendBps(currentMinor: number, previousMinor: number): number | null {
  if (previousMinor <= 0) return currentMinor > 0 ? null : 0;
  return Math.round(((currentMinor - previousMinor) / previousMinor) * 10_000);
}

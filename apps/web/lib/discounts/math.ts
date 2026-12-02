export type DiscountKind = "percent" | "amount";

export type ManualDiscountInput = {
  kind: DiscountKind;
  value: number;
  subtotalMinor: number;
  exponent: number;
  maxPercentBps?: number;
  reason?: string;
};

export type ManualDiscountResult =
  | { ok: true; discountMinor: number; label: string; valueBps?: number; valueMinor?: number }
  | { ok: false; error: ManualDiscountError };

export type ManualDiscountError =
  | "invalid_value"
  | "percent_out_of_range"
  | "exceeds_subtotal"
  | "reason_required";

export const MANUAL_DISCOUNT_ERRORS: Record<ManualDiscountError, string> = {
  invalid_value: "Discount value theek nahi hai.",
  percent_out_of_range: "Percentage 0 se 100 ke darmiyan honi chahiye.",
  exceeds_subtotal: "Discount order subtotal se zyada nahi ho sakta.",
  reason_required: "Manual discount ke liye reason likhna zaroori hai.",
};

export const MAX_MANUAL_PERCENT_BPS = 10_000;

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isValidCodeFormat(code: string): boolean {
  return /^[A-Z0-9_-]{2,32}$/.test(normalizeCode(code));
}

export function percentToBps(percent: number): number {
  return Math.round(percent * 100);
}

export function manualDiscountMinor(input: ManualDiscountInput): ManualDiscountResult {
  const { kind, value, subtotalMinor } = input;

  if (subtotalMinor <= 0) return { ok: false, error: "exceeds_subtotal" };
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: "invalid_value" };

  if (kind === "percent") {
    const bps = percentToBps(value);
    if (bps <= 0 || bps > (input.maxPercentBps ?? MAX_MANUAL_PERCENT_BPS)) {
      return { ok: false, error: "percent_out_of_range" };
    }
    const amount = Math.round((subtotalMinor * bps) / 10_000);
    if (amount > subtotalMinor) return { ok: false, error: "exceeds_subtotal" };
    return {
      ok: true,
      discountMinor: amount,
      valueBps: bps,
      label: `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}% off`,
    };
  }

  const amountMinor = Math.round(value * 10 ** input.exponent);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return { ok: false, error: "invalid_value" };
  if (amountMinor > subtotalMinor) return { ok: false, error: "exceeds_subtotal" };

  return {
    ok: true,
    discountMinor: amountMinor,
    valueMinor: amountMinor,
    label: "Amount off",
  };
}

export function describeDiscountLabel(input: {
  kind: "coupon" | "manual";
  code?: string | null;
  reason?: string | null;
}): string {
  if (input.kind === "coupon" && input.code) return `Discount (${input.code})`;
  if (input.reason) return `Discount (${input.reason})`;
  return "Discount";
}

export function parseDiscountValue(raw: string): number | null {
  const cleaned = raw.replace(/[,\s%]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned);
}

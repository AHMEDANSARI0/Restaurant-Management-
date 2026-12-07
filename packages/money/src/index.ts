export type CurrencyCode = "PKR" | "SAR" | "AED" | "USD" | "GBP" | "JPY" | "KWD";

export type Currency = {
  readonly code: CurrencyCode;
  readonly exponent: number;
  readonly symbol: string;
  readonly displayDecimals: number;
};

export const CURRENCIES: Record<CurrencyCode, Currency> = {
  PKR: { code: "PKR", exponent: 2, symbol: "Rs", displayDecimals: 0 },
  SAR: { code: "SAR", exponent: 2, symbol: "SR", displayDecimals: 2 },
  AED: { code: "AED", exponent: 2, symbol: "AED", displayDecimals: 2 },
  USD: { code: "USD", exponent: 2, symbol: "$", displayDecimals: 2 },
  GBP: { code: "GBP", exponent: 2, symbol: "£", displayDecimals: 2 },
  JPY: { code: "JPY", exponent: 0, symbol: "¥", displayDecimals: 0 },
  KWD: { code: "KWD", exponent: 3, symbol: "KD", displayDecimals: 3 },
};

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertSafeMinor(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`amount must be a safe integer minor value, received ${value}`);
  }
  return value;
}

export function scaleFor(exponent: number): number {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) {
    throw new MoneyError(`unsupported currency exponent: ${exponent}`);
  }
  return 10 ** exponent;
}

export function toMinor(amount: number | string, exponent: number): number {
  const scale = scaleFor(exponent);
  const text = typeof amount === "number" ? amount.toFixed(exponent) : amount.trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    throw new MoneyError(`invalid amount: ${amount}`);
  }
  const negative = text.startsWith("-");
  const [whole = "0", fraction = ""] = text.replace("-", "").split(".");
  const paddedFraction = (fraction + "0".repeat(exponent)).slice(0, exponent);
  const minor = Number(whole) * scale + Number(paddedFraction || "0");
  return assertSafeMinor(negative ? -minor : minor);
}

export function fromMinor(minor: number, exponent: number): number {
  assertSafeMinor(minor);
  return minor / scaleFor(exponent);
}

export function mulDivRound(
  value: number,
  numerator: number,
  denominator: number,
  mode: "half-up" | "floor" = "half-up",
): number {
  assertSafeMinor(value);
  if (denominator === 0) throw new MoneyError("division by zero");
  const product = BigInt(value) * BigInt(numerator);
  const divisor = BigInt(denominator);
  const negative = product < 0n !== divisor < 0n;
  const absProduct = product < 0n ? -product : product;
  const absDivisor = divisor < 0n ? -divisor : divisor;
  const quotient = mode === "half-up" ? (absProduct * 2n + absDivisor) / (absDivisor * 2n) : absProduct / absDivisor;
  const result = negative ? -quotient : quotient;
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError(`result out of safe integer range: ${result}`);
  }
  return Number(result);
}

export function percentOf(baseMinor: number, rateBps: number): number {
  return mulDivRound(baseMinor, rateBps, 10_000);
}

export function roundToNearest(minor: number, unit: number): number {
  if (unit <= 1) return assertSafeMinor(minor);
  return mulDivRound(minor, 1, unit) * unit;
}

export function allocate(totalMinor: number, weights: readonly number[]): number[] {
  assertSafeMinor(totalMinor);
  if (weights.length === 0) {
    if (totalMinor !== 0) throw new MoneyError("cannot allocate a non-zero amount across zero weights");
    return [];
  }
  const positive = weights.map((w) => (w < 0 ? 0 : w));
  const sum = positive.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    const base = Math.trunc(totalMinor / weights.length);
    let remainder = totalMinor - base * weights.length;
    const sign = totalMinor < 0 ? -1 : 1;
    return positive.map(() => {
      const share = base + (remainder !== 0 ? sign : 0);
      if (remainder !== 0) remainder -= sign;
      return share;
    });
  }

  // Largest remainder — exact integer math (BigInt), koi float nahi.
  // Wajah: `(total * weight) / sum` float mein 1 paisa ka farq daal sakta hai jab totals bare hon
  // (oracle test ne 40,665 carts ke baad yahi pakda).
  const negative = totalMinor < 0;
  const magnitude = Math.abs(totalMinor);
  const totalBig = BigInt(magnitude);
  const sumBig = BigInt(sum);
  const products = positive.map((w) => totalBig * BigInt(w));
  const floored = products.map((product) => Number(product / sumBig));
  const allocated = floored.reduce((a, b) => a + b, 0);
  let remainder = magnitude - allocated;

  const order = products
    .map((product, i) => ({ i, fraction: product % sumBig }))
    .sort((a, b) => (a.fraction === b.fraction ? a.i - b.i : b.fraction > a.fraction ? 1 : -1));

  const result = [...floored];
  for (const { i } of order) {
    if (remainder <= 0) break;
    result[i] = (result[i] ?? 0) + 1;
    remainder -= 1;
  }

  return negative ? result.map((value) => -value) : result;
}

export function sumMinor(values: readonly number[]): number {
  return assertSafeMinor(values.reduce((a, b) => a + b, 0));
}

export type FormatOptions = {
  currency: Currency;
  locale?: string;
  displayDecimals?: number;
  showSymbol?: boolean;
};

export function formatMoney(minor: number, options: FormatOptions): string {
  const { currency, locale = "en-PK", displayDecimals, showSymbol = true } = options;
  const decimals = displayDecimals ?? currency.displayDecimals;
  const value = minor / scaleFor(currency.exponent);
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return showSymbol ? `${currency.symbol} ${formatted}` : formatted;
}

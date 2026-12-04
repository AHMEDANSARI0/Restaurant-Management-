/**
 * Phone number normalisation — WhatsApp Cloud API ko E.164 chahiye (92…),
 * SMS gateways aksar local format (03…). Is liye dono bana kar rakhte hain.
 */

/** "0300-123 4567" → "03001234567" */
export function digitsOnly(input: string): string {
  return (input ?? "").replace(/[^0-9]/g, "");
}

/** Pakistani number ko E.164 bina plus: 03001234567 → 923001234567 */
export function toE164(input: string, defaultCountry = "92"): string | null {
  const digits = digitsOnly(input);
  if (!digits) return null;

  if (digits.startsWith("00")) {
    const trimmed = digits.slice(2);
    return trimmed.length >= 10 && trimmed.length <= 15 ? trimmed : null;
  }

  if (digits.startsWith(defaultCountry) && digits.length >= 11) return digits;

  if (digits.startsWith("0") && digits.length === 11) return `${defaultCountry}${digits.slice(1)}`;

  if (digits.length >= 10 && digits.length <= 15) return digits;

  return null;
}

/** Local SMS format: 923001234567 → 03001234567 */
export function toLocal(input: string, defaultCountry = "92"): string | null {
  const e164 = toE164(input, defaultCountry);
  if (!e164) return null;
  if (e164.startsWith(defaultCountry) && e164.length >= 12) return `0${e164.slice(defaultCountry.length)}`;
  return e164;
}

/**
 * Settings mein comma / newline / semicolon se alag kiye gaye numbers.
 * Duplicates hata dete hain, ghair-munasib numbers skip.
 */
export function parseRecipients(raw: string | null | undefined, defaultCountry = "92"): string[] {
  if (!raw) return [];

  const seen = new Set<string>();
  const out: string[] = [];

  for (const chunk of raw.split(/[,;\n]/)) {
    const e164 = toE164(chunk, defaultCountry);
    if (!e164 || seen.has(e164)) continue;
    seen.add(e164);
    out.push(e164);
  }

  return out;
}

/** UI mein dikhane ke liye: 923001234567 → 0300 1234567 */
export function formatPhone(input: string): string {
  const local = toLocal(input);
  if (!local) return input;
  if (local.length === 11) return `${local.slice(0, 4)} ${local.slice(4)}`;
  return local;
}

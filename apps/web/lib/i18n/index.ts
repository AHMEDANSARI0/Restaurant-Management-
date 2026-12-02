import type { Locale } from "@restaurant/config";
import ui from "../../messages/ui.json";

/**
 * UI translations — source text ke against (gettext style).
 *
 * Kyun source-key? Kyunki poora app pehle Roman Urdu mein likha gaya tha —
 * is tarah har string ka English aur Urdu tarjuma ek hi jagah rehta hai, aur
 * jo string abhi translate nahi hui wo Roman Urdu hi dikhati hai (crash nahi).
 *
 * Naya string add karein to `messages/ui.json` mein `en` + `ur` dono likhein —
 * `tests/unit/i18n.test.ts` check karta hai ke dono mojood hain.
 */

export type Translate = (source: string, vars?: Record<string, string | number>) => string;

export type UiDictionary = Record<string, { en: string; ur: string }>;

const DICTIONARY = ui as UiDictionary;

export const LOCALES = ["en", "ur"] as const;

export const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  ur: "اردو",
};

export function normalizeLocale(value: string | undefined | null): Locale {
  return value === "ur" ? "ur" : "en";
}

/** Text ko doosri zubaan mein badalta hai. Missing translation = source text. */
export function translate(
  locale: string | undefined | null,
  source: string,
  vars?: Record<string, string | number>,
): string {
  const key = source.trim();
  const entry = DICTIONARY[key];
  const lang = normalizeLocale(locale);
  let text = entry ? entry[lang] || entry.en || key : key;

  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }

  return text;
}

export function hasTranslation(source: string): boolean {
  return Boolean(DICTIONARY[source.trim()]);
}

export function translationMissing(locale: "en" | "ur"): string[] {
  return Object.entries(DICTIONARY)
    .filter(([, value]) => !value[locale] || !value[locale].trim())
    .map(([key]) => key);
}

export const dictionary = DICTIONARY;

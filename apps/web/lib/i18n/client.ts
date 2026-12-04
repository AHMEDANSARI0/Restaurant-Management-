"use client";

import { useLocale } from "next-intl";
import { useCallback } from "react";
import { normalizeLocale, translate } from "./index";

/**
 * Client component ke liye: `const tr = useTr();`
 *
 * Phase 28 — agar koi client component provider ke bahar render ho jaye to
 * `useLocale()` "No intl context found" phenkta hai aur poora page 500 ho jata hai.
 * Ab us surat mein English par chal jata hai (text kam se kam dikhta rehta hai).
 */
function useLocaleSafe(): string {
  try {
    return normalizeLocale(useLocale());
  } catch {
    return "en";
  }
}

export function useTr() {
  const locale = useLocaleSafe();
  return useCallback(
    (source: string, vars?: Record<string, string | number>) => translate(locale, source, vars),
    [locale],
  );
}

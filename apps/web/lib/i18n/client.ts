"use client";

import { useLocale } from "next-intl";
import { useCallback } from "react";
import { translate } from "./index";

/** Client component ke liye: `const tr = useTr();` */
export function useTr() {
  const locale = useLocale();
  return useCallback(
    (source: string, vars?: Record<string, string | number>) => translate(locale, source, vars),
    [locale],
  );
}

import { translate } from "@/lib/i18n";
import { normalizeLocale } from "@/lib/i18n";

/** Route handlers ke liye: cookie se locale padh kar translate karta hai. */
export function apiTr(request: { cookies: { get(name: string): { value: string } | undefined } }) {
  const locale = normalizeLocale(request.cookies.get("locale")?.value);
  return (source: string, vars?: Record<string, string | number>) => translate(locale, source, vars);
}

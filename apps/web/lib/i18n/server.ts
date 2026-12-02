import { getLocale } from "next-intl/server";
import { translate } from "./index";

export type Translate = (source: string, vars?: Record<string, string | number>) => string;

/** Server component ke liye: `const tr = await getTr();` phir `tr("Kuch ghalat hua.")` */
export async function getTr(): Promise<Translate> {
  const locale = await getLocale();
  return (source, vars) => translate(locale, source, vars);
}

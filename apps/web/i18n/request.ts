import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { normalizeLocale } from "@/lib/i18n";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  // Phase 28: sirf en/ur — koi ajeeb cookie value poori app ko 500 na kar de
  const locale = normalizeLocale(cookieStore.get("locale")?.value);
  const messages = (await import(`../messages/${locale}.json`)).default;
  return { locale, messages };
});

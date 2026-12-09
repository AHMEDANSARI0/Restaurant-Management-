import type { Metadata } from "next";
import { headers, cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { SwRegister } from "@/components/sw-register";
import { InstallPrompt } from "@/components/install-prompt";
import { OfflineBanner } from "@/components/offline-banner";
import { IdleGuard } from "@/components/idle-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeLocale } from "@/lib/i18n";
import { validateTokens } from "@restaurant/theme-tokens";
import type { ThemeTokens } from "@restaurant/theme-tokens";

export const metadata: Metadata = {
  title: "Restaurant SaaS",
  description: "Complete restaurant management — POS, KDS, online ordering",
  applicationName: "Restaurant SaaS",
  appleWebApp: { capable: true, title: "RestoSaaS", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

/** Phase 20 — phone ke status bar ka rang (minimal theme). */
export const viewport = { themeColor: "#111827" };

async function loadTenantTheme(slug: string | null): Promise<ThemeTokens | null> {
  if (!slug) return null;
  try {
    const supabase = createAdminClient();
    const { data: tenant } = await supabase
      .from("tenants")
      .select("id")
      .eq("slug", slug)
      .single();
    if (!tenant) return null;
    const { data: theme } = await supabase
      .from("themes")
      .select("tokens")
      .eq("tenant_id", tenant.id)
      .eq("is_active", true)
      .single();
    if (!theme) return null;
    return validateTokens(theme.tokens);
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const nonce = headerStore.get("x-nonce") ?? undefined;
  const tenantSlug = headerStore.get("x-tenant-slug");
  // Phase 28: cookie mein kuch bhi ho, sirf en/ur — warna messages ki import fail hoti hai
  const locale = normalizeLocale(cookieStore.get("locale")?.value);
  const dir = locale === "ur" ? "rtl" : "ltr";

  const messages = (await import(`../messages/${locale}.json`)).default;
  const tenantTokens = await loadTenantTheme(tenantSlug);

  return (
    <html lang={locale} dir={dir} nonce={nonce} suppressHydrationWarning>
      <body>
        <SwRegister />
        <ThemeProvider initialTokens={tenantTokens ?? undefined}>
          {/*
            Phase 28 — provider ke andar har wo cheez jo useTr() use karti hai.
            OfflineBanner pehle bahar tha: "No intl context found" aur poora page 500.
          */}
          <NextIntlClientProvider locale={locale} messages={messages}>
            <OfflineBanner />
            {/* Phase 57 — idle auto-lock: POS/KDS/admin, not login/lock/site */}
            <IdleGuard />
            {children}
            <InstallPrompt />
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

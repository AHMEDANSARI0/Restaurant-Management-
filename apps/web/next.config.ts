import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { loadEnvConfig } from "@next/env";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

// Monorepo: `.env.local` repo root par rehti hai, magar Next ka project root
// `apps/web` hai — is liye Next usay khud nahi padhta. Yahan hum repo root
// (aur zaroorat par cwd) se env load karte hain.
for (const dir of [resolve(process.cwd(), "../.."), process.cwd()]) {
  if (existsSync(join(dir, ".env.local")) || existsSync(join(dir, ".env.example"))) {
    loadEnvConfig(dir, process.env.NODE_ENV !== "production");
    break;
  }
}

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@restaurant/billing",
    "@restaurant/config",
    "@restaurant/money",
    "@restaurant/settings-engine",
    "@restaurant/theme-tokens",
    "@restaurant/validators",
  ],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);

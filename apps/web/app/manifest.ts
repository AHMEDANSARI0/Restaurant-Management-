import type { MetadataRoute } from "next";

/**
 * Phase 20 — install hone wala app (PWA).
 *
 * Minimal theme ke rang (safed background, near-black), icons public/ mein
 * generate hote hain (`tools/make-pwa-icons.py`), aur shortcuts se seedha
 * POS/Kitchen khul jata hai.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Restaurant SaaS",
    short_name: "RestoSaaS",
    description: "POS, kitchen display, menu, stock and reports — in one app.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#111827",
    categories: ["business", "food", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "POS", short_name: "POS", url: "/pos" },
      { name: "Kitchen", short_name: "KDS", url: "/kds" },
      { name: "Dashboard", short_name: "Admin", url: "/admin" },
    ],
  };
}

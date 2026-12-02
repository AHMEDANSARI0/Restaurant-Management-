import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import manifest from "../../apps/web/app/manifest";

/**
 * Phase 20 — offline shell (PWA).
 *
 * Waiter ka phone: internet chala jaye to POS khule, order liya jaye (queue),
 * aur internet aane par khud sync ho. Is test se ye baat lock hai:
 *   - manifest + icons valid (install ho sake),
 *   - service worker POST ko kabhi cache na kare,
 *   - offline page mojood aur public ho,
 *   - install prompt ek dafa "Not now" ke baad chup ho jaye.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const PUBLIC = path.join(ROOT, "public");
const SW = fs.readFileSync(path.join(PUBLIC, "sw.js"), "utf8");
const MIDDLEWARE = fs.readFileSync(path.join(ROOT, "middleware.ts"), "utf8");
const LAYOUT = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
const INSTALL = fs.readFileSync(path.join(ROOT, "components/install-prompt.tsx"), "utf8");
const BANNER = fs.readFileSync(path.join(ROOT, "components/offline-banner.tsx"), "utf8");
const SW_REGISTER = fs.readFileSync(path.join(ROOT, "components/sw-register.tsx"), "utf8");
const POS = fs.readFileSync(path.join(ROOT, "components/pos/pos-terminal.tsx"), "utf8");
const OFFLINE_PAGE = fs.readFileSync(path.join(ROOT, "app/offline/page.tsx"), "utf8");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

/** PNG ka asal size (IHDR se) — icon bhool kar ghalat size na ho. */
function pngSize(file: string): { width: number; height: number } {
  const buffer = fs.readFileSync(file);
  expect(buffer.subarray(1, 4).toString("ascii"), `${file} PNG nahi hai`).toBe("PNG");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe("manifest — app install ho sakti hai", () => {
  const m = manifest();

  it("standalone, apna scope aur start", () => {
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
  });

  it("minimal theme ke rang", () => {
    expect(m.theme_color).toBe("#111827");
    expect(m.background_color).toBe("#ffffff");
  });

  it("har icon file asal mein maujood hai aur size sahi hai", () => {
    const icons = m.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of icons) {
      const file = path.join(PUBLIC, icon.src!.replace(/^\//, ""));
      expect(fs.existsSync(file), `missing icon: ${icon.src}`).toBe(true);
      const size = pngSize(file);
      expect(`${size.width}x${size.height}`).toBe(icon.sizes);
    }
  });

  it("maskable icon bhi hai (Android ke liye)", () => {
    const purposes = (m.icons ?? []).map((icon) => icon.purpose);
    expect(purposes).toContain("maskable");
  });

  it("shortcuts se seedha POS/Kitchen khulta hai", () => {
    const urls = (m.shortcuts ?? []).map((shortcut) => shortcut.url);
    expect(urls).toEqual(["/pos", "/kds", "/admin"]);
  });
});

describe("service worker", () => {
  it("version aur cache names maujood hain", () => {
    expect(SW).toMatch(/const VERSION = "v\d+"/);
    expect(SW).toContain("resto-shell-");
    expect(SW).toContain("resto-pages-");
    expect(SW).toContain("resto-assets-");
  });

  it("purane caches activate par saaf hote hain aur app turant control leta hai", () => {
    expect(SW).toContain("caches.delete");
    expect(SW).toContain("self.clients.claim()");
    expect(SW).toContain("self.skipWaiting()");
  });

  it("offline page precache hota hai", () => {
    expect(SW).toContain('const OFFLINE_URL = "/offline"');
    expect(SW).toContain("PRECACHE");
  });

  it("POST/API kabhi cache nahi hote (order ki taraf se safety)", () => {
    expect(SW).toContain('if (request.method !== "GET") return;');
    expect(SW).toContain('if (url.pathname.startsWith("/api/")) return;');
  });

  it("pages network-first hain (timeout ke saath), phir cache, phir offline page", () => {
    expect(SW).toContain("NETWORK_TIMEOUT_MS");
    expect(SW).toContain("networkFirstPage");
    expect(SW).toContain('request.mode === "navigate"');
    expect(SW).toContain("caches.open(SHELL_CACHE)");
  });

  it("static assets cache-first, baqi stale-while-revalidate", () => {
    expect(SW).toContain("async function cacheFirst");
    expect(SW).toContain("_next/static");
    expect(SW).toContain("staleWhileRevalidate");
  });
});

describe("offline page", () => {
  it("public hai (bina login khule)", () => {
    expect(MIDDLEWARE).toContain('"/offline"');
  });

  it("asli screen hai — icon, wazahat aur dobara koshish", () => {
    expect(OFFLINE_PAGE).toContain('name="alert-triangle"');
    expect(OFFLINE_PAGE).toContain('tr("No internet")');
    expect(OFFLINE_PAGE).toContain('tr("Try again")');
    expect(OFFLINE_PAGE).toContain('href="/pos"');
  });
});

describe("install prompt aur offline banner", () => {
  it("layout dono dikhata hai", () => {
    expect(LAYOUT).toContain("<OfflineBanner />");
    expect(LAYOUT).toContain("<InstallPrompt />");
    expect(LAYOUT).toContain("<SwRegister />");
  });

  it("install prompt sirf install offer par aata hai, standalone par nahi", () => {
    expect(INSTALL).toContain('"beforeinstallprompt"');
    expect(INSTALL).toContain('window.matchMedia("(display-mode: standalone)")');
  });

  it("'Not now' ke baad dobara nahi poochta", () => {
    expect(INSTALL).toContain('DISMISS_KEY = "resto-install-dismissed"');
    expect(INSTALL).toContain("window.localStorage.setItem(DISMISS_KEY, \"1\")");
    expect(INSTALL).toContain("event.prompt()");
  });

  it("banner offline/online sunta hai aur screen reader ko batata hai", () => {
    expect(BANNER).toContain('window.addEventListener("offline"');
    expect(BANNER).toContain('window.addEventListener("online"');
    expect(BANNER).toContain('aria-live="polite"');
    expect(BANNER).toContain('tr("Back online")');
  });

  it("service worker update check karta hai (app band kiye baghair)", () => {
    expect(SW_REGISTER).toContain(".update()");
    expect(SW_REGISTER).toContain("visibilitychange");
  });

  it("POS menu IndexedDB mein cache karta hai", () => {
    expect(POS).toContain("writeCachedMenu(");
    expect(POS).toContain("payload: JSON.stringify(menu)");
  });

  it("saare naye labels dictionary mein hain (en + ur)", () => {
    for (const key of [
      "Install app",
      "Add to your home screen — one tap to open",
      "Not now",
      "You are offline — orders are saved and will sync",
      "Back online",
      "No internet",
      "Try again",
    ]) {
      expect(ui[key]?.en, key).toBeTruthy();
      expect(ui[key]?.ur, key).toBeTruthy();
    }
  });
});

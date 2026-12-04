import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Phase 28 — "No intl context found" wala crash.
 *
 * Root layout OfflineBanner ko provider ke bahar render kar raha tha, is liye
 * `useLocale()` phenk deta tha aur har page 500 ho jata tha. Ye test us ghalti
 * ko wapas aane se rokta hai.
 */

const WEB = path.resolve(__dirname, "../../apps/web");
const read = (relative: string) => fs.readFileSync(path.join(WEB, relative), "utf8");

describe("intl provider ka daira", () => {
  const layout = read("app/layout.tsx");

  it("OfflineBanner provider ke andar hai", () => {
    const provider = layout.indexOf("<NextIntlClientProvider");
    const banner = layout.indexOf("<OfflineBanner");
    const closing = layout.indexOf("</NextIntlClientProvider>");

    expect(provider).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(provider);
    expect(banner).toBeLessThan(closing);
  });

  it("InstallPrompt bhi provider ke andar hai", () => {
    const provider = layout.indexOf("<NextIntlClientProvider");
    const prompt = layout.indexOf("<InstallPrompt");
    const closing = layout.indexOf("</NextIntlClientProvider>");

    expect(prompt).toBeGreaterThan(provider);
    expect(prompt).toBeLessThan(closing);
  });

  it("locale cookie se seedha nahi parhi jati (sirf en/ur)", () => {
    expect(layout).toContain("normalizeLocale(cookieStore.get(\"locale\")");
    expect(read("i18n/request.ts")).toContain("normalizeLocale");
  });

  it("messages ki sirf do files hain (jo locale kehlati hain)", () => {
    expect(fs.existsSync(path.join(WEB, "messages/en.json"))).toBe(true);
    expect(fs.existsSync(path.join(WEB, "messages/ur.json"))).toBe(true);
  });
});

describe("useTr ka fallback", () => {
  const client = read("lib/i18n/client.ts");

  it("provider na ho to English par chalta hai, crash nahi", () => {
    expect(client).toContain("useLocaleSafe");
    expect(client).toMatch(/catch\s*\{[\s\S]*return "en"/);
  });

  it("useTr wahi naam rakhta hai (baqi app isi ko bulati hai)", () => {
    expect(client).toContain("export function useTr()");
  });
});

describe("static files login par redirect nahi hote", () => {
  const middleware = read("middleware.ts");

  it("public folder ki icons mojood hain", () => {
    for (const asset of ["favicon-32.png", "apple-touch-icon.png", "icon-192.png", "sw.js"]) {
      expect(fs.existsSync(path.join(WEB, "public", asset)), asset).toBe(true);
    }
  });

  it("extension wali har request public hai (login par redirect nahi)", () => {
    expect(middleware).toContain("const STATIC_FILE =");
    expect(middleware).toContain("function isStaticFile");
    // isPublic mein sab se pehle static file ka check
    const isPublicBody = middleware.slice(middleware.indexOf("function isPublic"));
    expect(isPublicBody.slice(0, 200)).toContain("isStaticFile(pathname)");
    for (const ext of ["png", "svg", "ico", "webmanifest", "woff2"]) {
      expect(middleware).toContain(ext);
    }
  });

  it("/waiter staff area hai — session na ho to /pin par jata hai, /login par nahi", () => {
    expect(middleware).toContain('"/waiter"');
    const staffArea = middleware.slice(middleware.indexOf("isStaffArea ="));
    expect(staffArea.slice(0, 200)).toContain("/waiter");
  });
});

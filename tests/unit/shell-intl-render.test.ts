import { describe, it, expect } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { useTr } from "../../apps/web/lib/i18n/client";

/**
 * Phase 28 — asli render test.
 *
 * Jo crash aaya tha wo yahi tha: provider ke bahar `useLocale()` phenk deta hai.
 * Yahan dono halat render karke dekhi jati hain — bahar English, andar Urdu.
 */

function Probe() {
  const tr = useTr();
  return h("span", null, tr("Send to kitchen"));
}

describe("useTr ka render", () => {
  it("provider ke baghair crash nahi — English", () => {
    const html = renderToStaticMarkup(h(Probe));
    expect(html).toContain("Send to kitchen");
  });

  it("provider ke andar Urdu aati hai", () => {
    const html = renderToStaticMarkup(
      h(NextIntlClientProvider, { locale: "ur", messages: {} }, h(Probe)),
    );
    expect(html).toContain("کچن بھیجیں");
  });

  it("provider ke andar English bhi theek", () => {
    const html = renderToStaticMarkup(
      h(NextIntlClientProvider, { locale: "en", messages: {} }, h(Probe)),
    );
    expect(html).toContain("Send to kitchen");
  });
});

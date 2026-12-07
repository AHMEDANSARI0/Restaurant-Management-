import { describe, expect, it } from "vitest";
import { checkSameOrigin } from "@/lib/http/origin";

function req(url: string, headers: Record<string, string>) {
  return { url, headers: new Headers(headers) };
}

const BASE = "http://localhost:3000/api/pos/orders";

describe("CSRF — same-origin guard", () => {
  it("same origin POST allow hota hai", () => {
    expect(checkSameOrigin(req(BASE, { origin: "http://localhost:3000" })).ok).toBe(true);
  });

  it("cross-site origin block hota hai", () => {
    const verdict = checkSameOrigin(req(BASE, { origin: "https://evil.example" }));
    expect(verdict).toEqual({ ok: false, status: 403, reason: "origin_mismatch" });
  });

  it("bina origin aur bina sec-fetch-site block hota hai", () => {
    const verdict = checkSameOrigin(req(BASE, {}));
    expect(verdict).toEqual({ ok: false, status: 403, reason: "missing_origin" });
  });

  it("browser ka sec-fetch-site: same-origin accept hota hai", () => {
    expect(checkSameOrigin(req(BASE, { "sec-fetch-site": "same-origin" })).ok).toBe(true);
  });

  it("sec-fetch-site: cross-site reject hota hai", () => {
    expect(checkSameOrigin(req(BASE, { "sec-fetch-site": "cross-site" })).ok).toBe(false);
  });

  it("LAN par host header wala origin bhi chalta hai", () => {
    const request = req("http://192.168.1.20:3000/api/pos/payments", {
      origin: "http://192.168.1.20:3000",
      host: "192.168.1.20:3000",
    });
    expect(checkSameOrigin(request).ok).toBe(true);
  });

  it("proxy ke peeche x-forwarded-host + proto kaam karte hain", () => {
    const request = req("http://internal:3000/api/pos/payments", {
      origin: "https://pos.example.pk",
      "x-forwarded-host": "pos.example.pk",
      "x-forwarded-proto": "https",
    });
    expect(checkSameOrigin(request).ok).toBe(true);
  });

  it("origin list (multiple) ka pehla value hi dekha jata hai", () => {
    expect(checkSameOrigin(req(BASE, { origin: "http://localhost:3000, http://evil.example" })).ok).toBe(true);
  });

  it("uppercase/port mismatch reject hota hai", () => {
    expect(checkSameOrigin(req(BASE, { origin: "http://localhost:3001" })).ok).toBe(false);
  });
});

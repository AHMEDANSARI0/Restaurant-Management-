import { describe, expect, it } from "vitest";
import {
  CODE_LENGTH,
  checkRedeem,
  defaultExpiry,
  formatGiftCardCode,
  generateGiftCardCode,
  hashGiftCardCode,
  last4,
  maskGiftCardCode,
  normalizeGiftCardCode,
  validateGiftCardCode,
} from "@/lib/giftcards/code";

/**
 * Phase 58 — gift card ka code aur balance.
 *
 * Do niyam: (1) code mein checksum hai — ek harf ghalat likha to card kaam nahi
 * karega (typing ki ghalti), (2) redeem kabhi bill se zyada nahi hota.
 */

describe("code format", () => {
  it("16 characters, dashes ke baghair save hota hai", () => {
    const code = generateGiftCardCode();
    const clean = normalizeGiftCardCode(code);
    expect(clean).toHaveLength(CODE_LENGTH);
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(clean).toMatch(/^[A-Z2-9]+$/);
    expect(code).not.toMatch(/[01ILO]/);
  });

  it("normalize dashes aur spaces hata deta hai", () => {
    expect(normalizeGiftCardCode(" ab2c-d3e4 f5g6-h7j8 ")).toBe("AB2CD3E4F5G6H7J8");
  });

  it("format har 4 ke baad dash lagata hai", () => {
    expect(formatGiftCardCode("ABCD1234EFGH5678")).toBe("ABCD-1234-EFGH-5678");
  });

  it("checksum theek ho to valid", () => {
    const code = generateGiftCardCode();
    expect(validateGiftCardCode(code).ok).toBe(true);
    expect(validateGiftCardCode(normalizeGiftCardCode(code)).ok).toBe(true);
  });

  it("ek harf badalne par checksum pakar leta hai", () => {
    const code = generateGiftCardCode();
    const broken = (code[0] === "A" ? "B" : "A") + code.slice(1);
    const result = validateGiftCardCode(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("checksum");
  });

  it("galat lambai aur galat harf alag reason dete hain", () => {
    const short = validateGiftCardCode("ABC");
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.reason).toBe("length");

    const badChar = validateGiftCardCode("ABCD-1234-EFGH-OOOO");
    expect(badChar.ok).toBe(false);
    if (!badChar.ok) expect(badChar.reason).toBe("charset");
  });

  it("mask sirf aakhri 4 dikhata hai", () => {
    const code = "ABCD1234EFGH5678";
    expect(last4(code)).toBe("EFGH");
    expect(maskGiftCardCode(code)).toBe("••••-••••-••••-EFGH");
  });

  it("hash stable aur plain code se mukhtalif", async () => {
    const code = "ABCD1234EFGH5678";
    const first = await hashGiftCardCode(formatGiftCardCode(code));
    const second = await hashGiftCardCode(code);
    expect(first).toBe(second);
    expect(first).toHaveLength(64);
    expect(first).not.toContain("ABCD");
  });
});

describe("redeem", () => {
  const card = { initialMinor: 100_000, balanceMinor: 100_000, isActive: true, expiresOn: null };

  it("poore bill jitna katta hai", () => {
    const result = checkRedeem({ card, dueMinor: 40_000 });
    expect(result).toEqual({ ok: true, amountMinor: 40_000, balanceAfterMinor: 60_000 });
  });

  it("bill kam ho to sirf bill jitna", () => {
    const small = { ...card, balanceMinor: 5_000 };
    const result = checkRedeem({ card: small, dueMinor: 40_000 });
    expect(result.ok && result.amountMinor).toBe(5_000);
  });

  it("card se zyada nahi liya jata (change nahi milta)", () => {
    const result = checkRedeem({ card: { ...card, balanceMinor: 10_000 }, dueMinor: 40_000, requestedMinor: 90_000 });
    expect(result.ok && result.amountMinor).toBe(10_000);
  });

  it("band, expire aur khali card reject hote hain", () => {
    expect(checkRedeem({ card: { ...card, isActive: false }, dueMinor: 100 }).ok).toBe(false);
    expect(
      checkRedeem({ card: { ...card, expiresOn: "2026-01-01" }, dueMinor: 100, today: "2026-12-01" }).ok,
    ).toBe(false);
    expect(checkRedeem({ card: { ...card, balanceMinor: 0 }, dueMinor: 100 }).ok).toBe(false);
  });

  it("bill pehle se paid ho to card nahi katta", () => {
    expect(checkRedeem({ card, dueMinor: 0 }).ok).toBe(false);
  });

  it("0 ya negative amount reject", () => {
    expect(checkRedeem({ card, dueMinor: 100, requestedMinor: 0 }).ok).toBe(false);
  });

  it("default expiry 12 mahine aage", () => {
    expect(defaultExpiry(new Date("2026-12-01T00:00:00Z"))).toBe("2027-12-01");
  });
});

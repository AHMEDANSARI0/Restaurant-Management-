import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ORDERING_SETTINGS,
  otpDecision,
  phoneHash,
  newOtpCode,
  money,
  whatsappShareLink,
  trackingMessage,
  slotLabel,
} from "../../apps/web/lib/website/ordering";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0037_ordering_w2.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const ROUTE = fs.readFileSync(path.join(ROOT, "apps/web/app/api/public/orders/route.ts"), "utf8");
const PLACE = fs.readFileSync(path.join(ROOT, "apps/web/lib/public/place-order.ts"), "utf8");

describe("ordering settings", () => {
  it("defaults are sane", () => {
    expect(DEFAULT_ORDERING_SETTINGS.slotIntervalMinutes).toBe(15);
    expect(DEFAULT_ORDERING_SETTINGS.leadTimeMinutes).toBe(20);
    expect(DEFAULT_ORDERING_SETTINGS.busyPaused).toBe(false);
    expect(DEFAULT_ORDERING_SETTINGS.otpThresholdMinor).toBeGreaterThan(0);
  });
});

describe("risk-based OTP", () => {
  it("small safe order never asks for OTP", () => {
    const decision = otpDecision(50000, 0, 500000, 3);
    expect(decision.required).toBe(false);
    expect(decision.reason).toBeNull();
  });

  it("big amount asks for OTP", () => {
    expect(otpDecision(500000, 0, 500000, 3)).toEqual({
      required: true,
      reason: "amount",
      thresholdMinor: 500000,
    });
  });

  it("too many attempts ask for OTP even on a small order", () => {
    expect(otpDecision(1000, 3, 500000, 3).reason).toBe("attempts");
  });

  it("attempts win over amount when both trip", () => {
    expect(otpDecision(900000, 5, 500000, 3).reason).toBe("attempts");
  });

  it("a zero threshold disables the amount rule (owner choice)", () => {
    expect(otpDecision(9_000_000, 0, 0, 3).required).toBe(false);
  });
});

describe("OTP secrets", () => {
  it("codes are four digits and not repeated every time", () => {
    const codes = new Set(Array.from({ length: 40 }, () => newOtpCode()));
    expect([...codes].every((code) => /^[1-9][0-9]{3}$/.test(code))).toBe(true);
    expect(codes.size).toBeGreaterThan(20);
  });

  it("the phone hash is stable, secret-dependent and hides the number", () => {
    const a = phoneHash("0300-1234567", "secret-a");
    const b = phoneHash("03001234567", "secret-a");
    const c = phoneHash("03001234567", "secret-b");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain("0300");
    expect(a).toHaveLength(64);
  });
});

describe("tracking + slots", () => {
  it("whatsapp link carries the message", () => {
    const link = whatsappShareLink("03001234567", "Order #12 — https://x.test/o/abc");
    expect(link.startsWith("https://wa.me/923001234567?text=")).toBe(true);
    expect(decodeURIComponent(link)).toContain("Order #12");
  });

  it("tracking message names the restaurant and order", () => {
    const text = trackingMessage({ restaurant: "Biryani House", orderNumber: 12, url: "https://x.test/o/abc" });
    expect(text).toContain("Biryani House");
    expect(text).toContain("#12");
  });

  it("slot label is short and human", () => {
    const label = slotLabel("2026-12-01T14:30:00+05:00");
    expect(label.length).toBeGreaterThan(4);
    expect(label).toMatch(/[0-9]{2}:[0-9]{2}/);
  });

  it("money parsing never produces NaN", () => {
    expect(money("Rs 4,500")).toBe(4500);
    expect(money("")).toBe(0);
    expect(money("abc")).toBe(0);
  });
});

describe("wiring", () => {
  it("migration 0037 is combined", () => {
    expect(COMBINE).toContain("0037_ordering_w2.sql");
  });

  it("the order route verifies OTP before placing", () => {
    expect(ROUTE).toContain("otpChallengeId");
    expect(ROUTE).toContain("verifyOrderOtp");
    expect(ROUTE.indexOf("verifyOrderOtp")).toBeLessThan(ROUTE.indexOf("placePublicOrder({"));
  });

  it("the requested slot is written on the order", () => {
    expect(ROUTE).toContain("requestedFor");
    expect(PLACE).toContain("public_order_set_slot");
  });

  it("a past slot is refused by the database, not just the UI", () => {
    expect(SQL).toContain("requested time is in the past");
    expect(SQL).toContain("requested_for timestamptz");
  });

  it("OTP rows survive (audit) and codes are hashed", () => {
    expect(SQL).toContain("order_otp_no_delete");
    expect(SQL).toContain("md5(v_code)");
    expect(SQL).not.toMatch(/insert into public\.order_otp[^;]*v_code[^;]*values \(v_tenant, v_phone_hash, v_code/);
  });

  it("guest data can be exported and anonymized, money untouched", () => {
    expect(SQL).toContain("function public.site_data_export");
    expect(SQL).toContain("function public.site_data_anonymize");
    expect(SQL).toContain("set customer_name = null");
    expect(SQL).not.toMatch(/anonymize[\s\S]{0,400}total_minor = 0/);
  });

  it("busy pause blocks slots but not the menu", () => {
    expect(SQL).toContain("if coalesce(v_settings.busy_paused, false) then");
    expect(SQL).toContain("'busy', true");
  });
});

import { describe, it, expect } from "vitest";
import {
  tenantSlugSchema,
  pinSchema,
  branchSchema,
  normalizePhone,
} from "@restaurant/validators";

describe("validators", () => {
  it("validates tenant slugs", () => {
    expect(tenantSlugSchema.safeParse("demo-restaurant").success).toBe(true);
    expect(tenantSlugSchema.safeParse("Demo").success).toBe(false);
    expect(tenantSlugSchema.safeParse("ab").success).toBe(false);
  });

  it("validates PINs", () => {
    expect(pinSchema.safeParse("1234").success).toBe(true);
    expect(pinSchema.safeParse("123456").success).toBe(true);
    expect(pinSchema.safeParse("123").success).toBe(false);
    expect(pinSchema.safeParse("12a4").success).toBe(false);
  });

  it("validates branch cutoff", () => {
    expect(branchSchema.safeParse({ name: "Main" }).success).toBe(true);
    expect(branchSchema.safeParse({ name: "Main", businessDayCutoff: "25:00" }).success).toBe(false);
  });

  it("normalizes Pakistani phone numbers", () => {
    expect(normalizePhone("03001234567")).toBe("+923001234567");
    expect(normalizePhone("+92 300 1234567")).toBe("+923001234567");
    expect(normalizePhone("00923001234567")).toBe("+923001234567");
    expect(normalizePhone("923001234567")).toBe("+923001234567");
  });
});

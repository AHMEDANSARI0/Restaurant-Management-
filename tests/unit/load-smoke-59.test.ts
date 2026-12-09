import { describe, expect, it } from "vitest";
import { evaluateRun, orderBody, percentile } from "../../scripts/load-smoke.mjs";

/**
 * Phase 59 — load smoke ka faisla (bar) aur order body.
 *
 * Kyun test: bar (`p95 < 1500 ms`, error `< 1%`, 5xx = 0) ek **wada** hai. Agar
 * script ka hisaab ghalat ho to bar jhoota pass ho jata hai — us se bura kuch nahi.
 * Yahan mock numbers se bar tor kar dekha jata hai.
 */

describe("percentile", () => {
  it("khali list par 0 deta hai (crash nahi)", () => {
    expect(percentile([], 95)).toBe(0);
  });

  it("nearest-rank p95 deta hai", () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentile(values, 50)).toBe(51);
    expect(percentile(values, 95)).toBe(96);
    expect(percentile(values, 100)).toBe(100);
  });

  it("sort kar ke hisaab karta hai (input ki tarteeb par bharosa nahi)", () => {
    expect(percentile([900, 100, 500], 50)).toBe(500);
  });
});

describe("evaluateRun", () => {
  it("tez aur saaf run pass hota hai", () => {
    const result = evaluateRun({
      latencies: Array.from({ length: 100 }, () => 120),
      errors: 0,
      serverErrors: 0,
    });
    expect(result.pass).toBe(true);
    expect(result.p95).toBe(120);
    expect(result.fails).toEqual([]);
  });

  it("dheema run (p95 >= 1500 ms) fail hota hai", () => {
    const latencies = [...Array.from({ length: 90 }, () => 100), ...Array.from({ length: 10 }, () => 2000)];
    const result = evaluateRun({ latencies, errors: 0, serverErrors: 0 });
    expect(result.pass).toBe(false);
    expect(result.fails.join(" ")).toContain("p95");
  });

  it("1% se zyada error fail karta hai, 1% se kam nahi", () => {
    const latencies = Array.from({ length: 100 }, () => 100);
    expect(evaluateRun({ latencies, errors: 0, serverErrors: 0 }).pass).toBe(true);
    expect(evaluateRun({ latencies, errors: 1, serverErrors: 0 }).pass).toBe(false);
  });

  it("ek bhi 5xx fail karta hai (latency kitni bhi ho)", () => {
    const result = evaluateRun({
      latencies: Array.from({ length: 10 }, () => 50),
      errors: 0,
      serverErrors: 1,
    });
    expect(result.pass).toBe(false);
    expect(result.fails.join(" ")).toContain("server errors");
  });
});

describe("orderBody", () => {
  it("training order banata hai (asli cash/report se bahar)", () => {
    const body = orderBody(1, "11111111-1111-4111-8111-111111111111");
    expect(body.isTraining).toBe(true);
    expect(body.orderType).toBe("takeaway");
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].itemId).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("har order ka idempotency key alag hota hai (duplicate nahi banta)", () => {
    const first = orderBody(1, "x");
    const second = orderBody(2, "x");
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
    expect(first.clientOrderId).not.toBe(second.clientOrderId);
  });
});

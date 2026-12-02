import { describe, it, expect } from "vitest";
import {
  clampRange,
  csvEscape,
  formatQuantity,
  hourlyBuckets,
  isValidDate,
  majorUnits,
  previousRange,
  sharePercent,
  toCsv,
} from "../../apps/web/lib/reports/format";

describe("reports — date handling", () => {
  it("accepts only real ISO dates", () => {
    expect(isValidDate("2026-12-01")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("01-12-2026")).toBe(false);
    expect(isValidDate("")).toBe(false);
  });

  it("swaps reversed ranges", () => {
    expect(clampRange({ from: "2026-12-10", to: "2026-12-01" }, "2026-12-01")).toEqual({
      from: "2026-12-01",
      to: "2026-12-10",
    });
  });

  it("falls back to today for broken input", () => {
    expect(clampRange({ from: "nope", to: "2026-12-01" }, "2026-12-01")).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
    });
  });

  it("keeps long ranges inside the cap", () => {
    const clamped = clampRange({ from: "2024-01-01", to: "2026-12-01" }, "2026-12-01", 30);
    expect(clamped.to).toBe("2026-12-01");
    expect(clamped.from).toBe("2026-11-02");
  });

  it("computes the previous period of equal length", () => {
    expect(previousRange({ from: "2026-12-01", to: "2026-12-07" })).toEqual({
      from: "2026-11-24",
      to: "2026-11-30",
    });
  });
});

describe("reports — csv", () => {
  it("escapes commas, quotes and newlines", () => {
    expect(csvEscape("plain")).toBe("plain");
    expect(csvEscape("a,b")).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape("line\nbreak")).toBe('"line\nbreak"');
    expect(csvEscape(null)).toBe("");
  });

  it("builds a header plus rows with a trailing newline", () => {
    const csv = toCsv(
      ["date", "orders", "net"],
      [
        ["2026-12-01", 4, "1200.00"],
        ["2026-12-02", 1, "300.00"],
      ],
    );

    expect(csv).toBe("date,orders,net\n2026-12-01,4,1200.00\n2026-12-02,1,300.00\n");
  });

  it("keeps rows aligned when a value is missing", () => {
    expect(toCsv(["a", "b"], [["x", null]])).toBe("a,b\nx,\n");
  });
});

describe("reports — money and shares", () => {
  it("renders minor units as major strings", () => {
    expect(majorUnits(0)).toBe("0.00");
    expect(majorUnits(125050)).toBe("1250.50");
    expect(majorUnits(-500)).toBe("-5.00");
    expect(majorUnits(7500, 0)).toBe("7500");
    expect(majorUnits(1234, 3)).toBe("1.234");
  });

  it("guards against a zero total", () => {
    expect(sharePercent(0, 0)).toBe(0);
    expect(sharePercent(2500, 10000)).toBe(25);
    expect(sharePercent(1, 3)).toBe(33.3);
  });
});

describe("reports — hourly series", () => {
  it("merges rows for the same hour and sorts them", () => {
    const rows = hourlyBuckets([
      { hour: 18, order_count: 2, net_minor: 2000 },
      { hour: 12, order_count: 1, net_minor: 900 },
      { hour: 18, order_count: 3, net_minor: 3000 },
    ]);

    expect(rows).toEqual([
      { hour: 12, order_count: 1, net_minor: 900, label: "12:00" },
      { hour: 18, order_count: 5, net_minor: 5000, label: "18:00" },
    ]);
  });
});

describe("reports — quantities", () => {
  it("formats weights and counts", () => {
    expect(formatQuantity(1000)).toBe("1");
    expect(formatQuantity(1500)).toBe("1.5");
    expect(formatQuantity(1250)).toBe("1.25");
    expect(formatQuantity(250)).toBe("0.25");
  });
});

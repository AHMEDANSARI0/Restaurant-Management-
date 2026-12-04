import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { staffTotals, summarizeStaff, tipRateBps } from "../../apps/web/lib/reports/team";
import { summarizeTax, taxCsv, taxTotals } from "../../apps/web/lib/reports/tax";
import { ADMIN_NAV } from "../../apps/web/lib/nav/admin-nav";

/**
 * Phase 35 — do reports: waiter performance aur GST / tax summary.
 *
 * Ahem baat: voided order na ginti mein aata hai na paise mein, aur tax
 * rate ke hisaab se jama hota hai (jo order ke tax_breakdown mein mehfooz hai).
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

describe("waiter performance", () => {
  const rows = [
    { createdBy: "a", totalMinor: 100000, tipMinor: 5000, status: "completed" },
    { createdBy: "a", totalMinor: 50000, tipMinor: 0, status: "completed" },
    { createdBy: "b", totalMinor: 20000, tipMinor: 1000, status: "completed" },
    { createdBy: "b", totalMinor: 70000, tipMinor: 0, status: "voided" },
    { createdBy: null, totalMinor: 30000, tipMinor: 0, status: "completed" },
  ];

  it("bande ke hisaab se jama hota hai, zyada bika pehle", () => {
    const stats = summarizeStaff(rows, { a: "Ali", b: "Bilal" });
    // Ali 150000, phir profile ke baghair 30000, phir Bilal 20000
    expect(stats.map((stat) => stat.name)).toEqual(["Ali", "—", "Bilal"]);
    expect(stats[0]).toMatchObject({ orders: 2, grossMinor: 150000, tipsMinor: 5000 });
  });

  it("ausat har order ka", () => {
    const stats = summarizeStaff(rows, { a: "Ali" });
    expect(stats[0].averageMinor).toBe(75000);
  });

  it("voided na ginti mein na paise mein", () => {
    const stats = summarizeStaff(rows, { b: "Bilal" });
    const bilal = stats.find((stat) => stat.name === "Bilal")!;
    expect(bilal).toMatchObject({ orders: 1, grossMinor: 20000, voided: 1 });
  });

  it("profile ke baghair order '—' par (QR / API wale)", () => {
    const stats = summarizeStaff(rows);
    const unknown = stats.find((stat) => stat.profileId === null)!;
    expect(unknown.orders).toBe(1);
    expect(unknown.name).toBe("—");
  });

  it("jorh aur tip ka rate", () => {
    const stats = summarizeStaff(rows, { a: "Ali" });
    expect(staffTotals(stats)).toMatchObject({ orders: 4, grossMinor: 200000, tipsMinor: 6000, voided: 1 });
    expect(tipRateBps({ grossMinor: 100000, tipsMinor: 5000 })).toBe(500);
    expect(tipRateBps({ grossMinor: 0, tipsMinor: 500 })).toBe(0);
  });
});

describe("tax summary", () => {
  const rows = [
    {
      status: "completed",
      taxMinor: 6207,
      breakdown: [{ name: "GST 16%", rateBps: 1600, taxMinor: 6207, taxableMinor: 38793 }],
    },
    {
      status: "completed",
      taxMinor: 1600,
      breakdown: [{ name: "GST 16%", rateBps: 1600, taxMinor: 1600, taxableMinor: 10000 }],
    },
    {
      status: "voided",
      taxMinor: 9999,
      breakdown: [{ name: "GST 16%", rateBps: 1600, taxMinor: 9999, taxableMinor: 62500 }],
    },
    { status: "completed", taxMinor: 500, breakdown: null },
  ];

  it("rate ke hisaab se jama hota hai, voided chhoot jata hai", () => {
    const buckets = summarizeTax(rows);
    const gst = buckets.find((bucket) => bucket.rateBps === 1600)!;
    expect(gst).toMatchObject({ taxableMinor: 48793, taxMinor: 7807, orders: 2 });
  });

  it("breakdown na ho to poora tax ek bucket mein", () => {
    const buckets = summarizeTax([{ status: "completed", taxMinor: 500, breakdown: null }]);
    expect(buckets).toEqual([{ rateBps: 0, name: "Tax", taxableMinor: 0, taxMinor: 500, orders: 1 }]);
  });

  it("jorh aur CSV", () => {
    const buckets = summarizeTax(rows);
    expect(taxTotals(buckets)).toEqual({ taxableMinor: 48793, taxMinor: 8307 });
    const csv = taxCsv(buckets);
    expect(csv.split("\n")[0]).toBe("rate_percent,taxable,tax,orders");
    expect(csv).toContain("16.00,487.93,78.07,2");
  });
});

describe("pages aur navigation", () => {
  it("dono pages mojood hain", () => {
    expect(fs.existsSync(path.join(ROOT, "apps/web/app/(admin)/admin/reports/team/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "apps/web/app/(admin)/admin/reports/tax/page.tsx"))).toBe(true);
  });

  it("sidebar mein dono raste hain", () => {
    const hrefs = ADMIN_NAV.flatMap((group) => group.items.map((item) => item.href));
    expect(hrefs).toContain("/admin/reports/team");
    expect(hrefs).toContain("/admin/reports/tax");
  });

  it("dono pages admin scope ke baghair andar nahi aate", () => {
    for (const file of [
      "apps/web/app/(admin)/admin/reports/team/page.tsx",
      "apps/web/app/(admin)/admin/reports/tax/page.tsx",
    ]) {
      const page = read(file);
      expect(page, file).toContain("resolveAdminScope");
      expect(page, file).toContain('redirect("/login');
    }
  });

  it("POS course chips Phase 34 ka hissa hain", () => {
    const pos = read("apps/web/components/pos/pos-terminal.tsx");
    expect(pos).toContain("COURSE_CHOICES");
    expect(pos).toContain("course: line.course");
  });
});

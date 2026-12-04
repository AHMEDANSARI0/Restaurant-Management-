import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  SPLIT_CHOICES,
  isFullySplit,
  nextShareDue,
  partsForAmount,
  shareAmount,
  sharePosition,
  sharesPaid,
  splitEvenly,
} from "../../apps/web/lib/payments/split";

/**
 * Phase 24 — ek bill, kai log.
 *
 * Sab se ahem baat: hisson ka jorh hamesha poora bill hona chahiye. Ek paisa
 * bhi kam ya zyada nahi — warna cashier ka hisaab nahi milta.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

describe("barabar hisse", () => {
  it("hisson ka jorh poora bill hota hai", () => {
    for (const total of [0, 1, 100, 1200, 1201, 999, 100_000, 1_234_567]) {
      for (const parts of [1, 2, 3, 4, 5, 6, 7, 9]) {
        const shares = splitEvenly(total, parts);
        expect(shares.length, `${total}/${parts}`).toBe(parts);
        expect(shares.reduce((sum, value) => sum + value, 0), `${total}/${parts}`).toBe(total);
        expect(new Set(shares).size <= 2, "faraq sirf 1 paisa").toBe(true);
      }
    }
  });

  it("bacha hua paisa pehle hisson mein jata hai", () => {
    expect(splitEvenly(100, 3)).toEqual([34, 33, 33]);
    expect(splitEvenly(10, 4)).toEqual([3, 3, 2, 2]);
    expect(splitEvenly(1000, 3)).toEqual([334, 333, 333]);
  });

  it("galat parts par bhi crash nahi hota", () => {
    expect(splitEvenly(500, 0)).toEqual([500]);
    expect(splitEvenly(500, -3)).toEqual([500]);
    expect(splitEvenly(-100, 2)).toEqual([0, 0]);
  });

  it("choices 2 se 6 tak hain", () => {
    expect([...SPLIT_CHOICES]).toEqual([2, 3, 4, 5, 6]);
    expect(shareAmount(900, 3)).toBe(300);
  });
});

describe("kitne hisse poore ho gaye", () => {
  it("paid amount se hisaab", () => {
    expect(sharesPaid(900, 0, 3)).toBe(0);
    expect(sharesPaid(900, 299, 3)).toBe(0);
    expect(sharesPaid(900, 300, 3)).toBe(1);
    expect(sharesPaid(900, 600, 3)).toBe(2);
    expect(sharesPaid(900, 900, 3)).toBe(3);
    expect(sharesPaid(900, 1200, 3)).toBe(3);
  });

  it("rounding wale bill par bhi theek", () => {
    // 100 / 3 = 34, 33, 33
    expect(sharesPaid(100, 34, 3)).toBe(1);
    expect(sharesPaid(100, 67, 3)).toBe(2);
    expect(sharesPaid(100, 99, 3)).toBe(2);
    expect(isFullySplit(100, 100, 3)).toBe(true);
    expect(isFullySplit(100, 99, 3)).toBe(false);
  });

  it("agla hissa: adhoora hissa pehle poora hota hai", () => {
    expect(nextShareDue(900, 0, 3)).toBe(300);
    expect(nextShareDue(900, 100, 3)).toBe(200);
    expect(nextShareDue(900, 300, 3)).toBe(300);
    expect(nextShareDue(900, 900, 3)).toBe(0);
    // 100 / 3 → pehla 34, phir 33 ...
    expect(nextShareDue(100, 0, 3)).toBe(34);
    expect(nextShareDue(100, 34, 3)).toBe(33);
  });

  it("guest number 1 se shuru hota hai aur hadd se aage nahi jata", () => {
    expect(sharePosition(900, 0, 3)).toBe(1);
    expect(sharePosition(900, 300, 3)).toBe(2);
    expect(sharePosition(900, 600, 3)).toBe(3);
    expect(sharePosition(900, 900, 3)).toBe(3);
  });

  it("per-head amount se hisse nikalte hain", () => {
    expect(partsForAmount(1000, 250)).toBe(4);
    expect(partsForAmount(1000, 300)).toBe(4);
    expect(partsForAmount(1000, 1000)).toBe(1);
    expect(partsForAmount(0, 0)).toBe(1);
  });
});

describe("screen par kahan juda hai", () => {
  it("payment sheet mein split chips aur paid-state hai", () => {
    const sheet = read("components/pos/payment-sheet.tsx");
    expect(sheet).toContain("SPLIT_CHOICES.map");
    expect(sheet).toContain('tr("Split the bill equally")');
    expect(sheet).toContain('tr("Take this share")');
    expect(sheet).toContain("nextShareDue(totalMinor, paidState, parts)");
    // sheet ke andar payment ke baad paid amount update hoti hai
    expect(sheet).toContain("setPaidState(totalMinor - result.dueMinor)");
  });

  it("table bill sheet server se bill laata hai", () => {
    const sheet = read("components/pos/table-bill-sheet.tsx");
    expect(sheet).toContain("/api/pos/tables/${tableId}/orders");
    expect(sheet).toContain("PaymentSheet");
    expect(sheet).toContain('tr("Refresh")');
  });

  it("POS terminal se table bill khulta hai", () => {
    const terminal = read("components/pos/pos-terminal.tsx");
    expect(terminal).toContain("TableBillSheet");
    expect(terminal).toContain('tr("Table bill")');
    expect(terminal).toContain("setBillOpen(true)");
  });

  it("bill API PIN session aur tenant/branch ke baghair kuch nahi deta", () => {
    const route = read("app/api/pos/tables/[tableId]/orders/route.ts");
    expect(route).toContain("verifyPinSession");
    expect(route).toContain('status: 401');
    expect(route).toContain('.eq("tenant_id", session.tenantId)');
    expect(route).toContain('.eq("branch_id", session.branchId)');
    expect(route).toContain('from("order_payment_status")');
    expect(route).toContain("dueMinor:");
  });

  it("barabar hisson ka hisaab pure hai — koi DB call nahi", () => {
    // Phase 29 ne item-wise ke liye 0020 jori, magar barabar hisse aaj bhi
    // sirf ganit hain: split.ts mein koi supabase/import nahi.
    const lib = read("lib/payments/split.ts");
    expect(lib).not.toContain("supabase");
    expect(lib).not.toContain("createAdminClient");
    // record_payment partial payments pehle se leta hai
    const payments = read("app/api/pos/payments/route.ts");
    expect(payments).toContain("due_minor");
  });
});

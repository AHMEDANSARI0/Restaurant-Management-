import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ui from "../../apps/web/messages/ui.json";
import {
  CLAIM_METHODS,
  CLAIM_STATUSES,
  canConfirmClaim,
  canReconcile,
  canRoleConfirm,
  claimTotals,
  cleanReference,
  mapClaimError,
  methodLabelKey,
  needsManager,
  parseClaim,
  parseClaims,
  parsePublicBill,
  pendingByTable,
  statusLabelKey,
  statusTone,
  validateClaimInput,
  validateRejectReason,
  waitingLabel,
  type ClaimRow,
} from "../../apps/web/lib/claims/claims";

const ROOT = path.resolve(__dirname, "../..");
const THRESHOLD = 1_000_000; // Rs 10,000

function claim(overrides: Partial<ClaimRow> = {}): ClaimRow {
  return {
    id: "c1",
    orderId: "o1",
    orderNumber: 12,
    tableLabel: "T-4",
    tableId: "t1",
    amountMinor: 500_000,
    currency: "PKR",
    currencyExponent: 2,
    methodCode: "wallet_transfer",
    reference: "JC-99881234",
    note: null,
    status: "pending",
    claimedFrom: "guest",
    claimedAt: "2026-12-01T10:00:00Z",
    waitingMinutes: 4,
    decidedAt: null,
    decisionReason: null,
    paymentId: null,
    reconciledAt: null,
    branchId: "b1",
    thresholdMinor: THRESHOLD,
    ...overrides,
  };
}

describe("claims — reference aur method ki jaanch", () => {
  it("TID 4 se 64 harf", () => {
    expect(validateClaimInput({ methodCode: "wallet_transfer", reference: "12" })).toBe("too_short");
    expect(validateClaimInput({ methodCode: "wallet_transfer", reference: "1234" })).toBeNull();
    expect(validateClaimInput({ methodCode: "card", reference: "x".repeat(65) })).toBe("too_long");
  });

  it("cash claim nahi banta", () => {
    expect(validateClaimInput({ methodCode: "cash", reference: "CASH-1234" })).toBe("method");
    expect(CLAIM_METHODS.includes("cash" as never)).toBe(false);
  });

  it("reference saaf hota hai", () => {
    expect(cleanReference("  JC-99  1234 ")).toBe("JC-99 1234");
  });

  it("reject ki wajah kam az kam 3 harf", () => {
    expect(validateRejectReason("ok")).toBe("too_short");
    expect(validateRejectReason("screenshot galat")).toBeNull();
  });
});

describe("claims — kis ke haath mein confirm ka ikhtiyar", () => {
  it("waiter chhoti raqam khud, bari raqam nahi", () => {
    expect(canRoleConfirm("waiter", 500_000, THRESHOLD)).toBe(true);
    expect(canRoleConfirm("waiter", 2_000_000, THRESHOLD)).toBe(false);
  });

  it("cashier / manager / owner ke liye koi hadd nahi", () => {
    expect(canRoleConfirm("cashier", 9_000_000, THRESHOLD)).toBe(true);
    expect(canRoleConfirm("manager", 9_000_000, THRESHOLD)).toBe(true);
    expect(canRoleConfirm("owner", 9_000_000, THRESHOLD)).toBe(true);
  });

  it("kitchen / rider / customer kuch confirm nahi karte", () => {
    expect(canRoleConfirm("kitchen", 100, THRESHOLD)).toBe(false);
    expect(canRoleConfirm("rider", 100, THRESHOLD)).toBe(false);
    expect(canRoleConfirm("customer", 100, THRESHOLD)).toBe(false);
  });

  it("pending ke ilawa kuch confirm nahi hota", () => {
    expect(canConfirmClaim("cashier", claim({ status: "confirmed" }))).toBe(false);
    expect(canConfirmClaim("waiter", claim({ amountMinor: 2_000_000 }))).toBe(false);
    expect(needsManager("waiter", claim({ amountMinor: 2_000_000 }))).toBe(true);
    expect(needsManager("owner", claim({ amountMinor: 2_000_000 }))).toBe(false);
  });

  it("bank se milana sirf cashier+ ka kaam", () => {
    expect(canReconcile("cashier")).toBe(true);
    expect(canReconcile("owner")).toBe(true);
    expect(canReconcile("waiter")).toBe(false);
  });
});

describe("claims — hisaab aur labels", () => {
  it("totals: pending, confirmed, bank se baqi", () => {
    const totals = claimTotals([
      claim({ id: "a", amountMinor: 100_000, waitingMinutes: 7 }),
      claim({ id: "b", amountMinor: 250_000, waitingMinutes: 20 }),
      claim({ id: "c", status: "confirmed", amountMinor: 300_000, reconciledAt: "2026-12-01T12:00:00Z" }),
      claim({ id: "d", status: "confirmed", amountMinor: 400_000 }),
      claim({ id: "e", status: "rejected" }),
    ]);

    expect(totals.pending).toBe(2);
    expect(totals.pendingMinor).toBe(350_000);
    expect(totals.oldestWaitingMinutes).toBe(20);
    expect(totals.confirmed).toBe(2);
    expect(totals.confirmedMinor).toBe(700_000);
    expect(totals.unreconciled).toBe(1);
    expect(totals.rejected).toBe(1);
  });

  it("table ke hisaab se pending ginti", () => {
    const map = pendingByTable([
      claim({ id: "a", tableId: "t1" }),
      claim({ id: "b", tableId: "t1" }),
      claim({ id: "c", tableId: "t2", status: "confirmed" }),
      claim({ id: "d", tableId: null }),
    ]);

    expect(map).toEqual({ t1: 2 });
  });

  it("intezaar ka waqt aasan lafzon mein", () => {
    expect(waitingLabel(0)).toBe("abhi");
    expect(waitingLabel(9)).toBe("9 min");
    expect(waitingLabel(75)).toBe("1 ghante");
  });

  it("har status ka apna label aur rang", () => {
    expect(CLAIM_STATUSES).toHaveLength(5);
    expect(statusLabelKey("pending")).toContain("Pending");
    expect(statusLabelKey("confirmed")).toBe("Confirmed");
    expect(statusTone("pending")).toBe("warning");
    expect(statusTone("confirmed")).toBe("success");
    expect(statusTone("rejected")).toBe("destructive");
    expect(statusTone("expired")).toBe("muted");
  });

  it("method ke labels", () => {
    expect(methodLabelKey("wallet_transfer")).toBe("Wallet / bank transfer");
    expect(methodLabelKey("card")).toBe("Card terminal");
    expect(methodLabelKey("cash")).toBe("Cash");
  });
});

describe("claims — database row se shape", () => {
  it("parseClaim", () => {
    const row = parseClaim({
      id: "c1",
      order_id: "o1",
      order_number: 12,
      table_label: "T-4",
      table_id: "t1",
      amount_minor: "500000",
      currency: "PKR",
      currency_exponent: 2,
      method_code: "wallet_transfer",
      reference: "JC-99881234",
      status: "pending",
      claimed_from: "guest",
      claimed_at: "2026-12-01T10:00:00Z",
      waiting_minutes: "4",
      threshold_minor: 1000000,
    });

    expect(row.amountMinor).toBe(500_000);
    expect(row.waitingMinutes).toBe(4);
    expect(row.status).toBe("pending");
    expect(row.tableId).toBe("t1");
  });

  it("anjaan status pending hota hai (UI kabhi toot na jaye)", () => {
    expect(parseClaim({ status: "kuch-aur" }).status).toBe("pending");
    expect(parseClaims("not-an-array")).toEqual([]);
  });

  it("customer ka bill", () => {
    const bill = parsePublicBill({
      order_number: 12,
      table_label: "T-4",
      total_minor: 500000,
      paid_minor: 0,
      due_minor: 500000,
      claim_allowed: true,
      methods: [{ code: "wallet_transfer", name: "Wallet / bank transfer" }],
      claim: { id: "c1", status: "pending", amount_minor: 500000, reference: "JC-1", method_code: "wallet_transfer" },
    });

    expect(bill?.dueMinor).toBe(500_000);
    expect(bill?.claim?.status).toBe("pending");
    expect(bill?.methods[0].code).toBe("wallet_transfer");
    expect(parsePublicBill(null)).toBeNull();
  });
});

describe("claims — error ki wajah", () => {
  it("database ke messages aasan wajah mein", () => {
    expect(mapClaimError("order 1 is already fully paid")).toBe("already_paid");
    expect(mapClaimError("is bill par pehle se aik dawa pending hai")).toBe("claim_pending");
    expect(mapClaimError("ye transaction reference pehle istemaal ho chuka hai")).toBe("reference_used");
    expect(mapClaimError("needs_manager: ye raqam hadd (1000000) se zyada hai")).toBe("needs_manager");
    expect(mapClaimError("cash ka claim nahi banta")).toBe("cash_not_claimable");
    expect(mapClaimError("claim not found")).toBe("not_found");
    expect(mapClaimError("the accounting period for 2026-12-01 is closed")).toBe("period_locked");
    expect(mapClaimError("kuch aur hi ho gaya")).toBe("failed");
  });
});

describe("claims — wiring", () => {
  it("migration: table, RPCs aur guards", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/0031_payment_claims.sql"), "utf8");

    expect(sql).toContain("create table if not exists public.payment_claims");
    expect(sql).toContain("function public.payment_claim_create");
    expect(sql).toContain("function public.payment_claim_confirm");
    expect(sql).toContain("function public.payment_claim_decide");
    expect(sql).toContain("function public.payment_claim_reconcile");
    expect(sql).toContain("function public.payment_claim_queue");
    expect(sql).toContain("function public.public_claim_view");
    expect(sql).toContain("on delete to public.payment_claims do instead nothing");
    expect(sql).toContain("payment_claims_one_pending_idx");
    expect(sql).toContain("payment_claims_reference_idx");
  });

  it("confirm asli payment likhta hai (record_payment)", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/0031_payment_claims.sql"), "utf8");
    const start = sql.indexOf("create or replace function public.payment_claim_confirm");
    const body = sql.slice(start, start + 4000);

    expect(body).toContain("public.record_payment");
    expect(body).toContain("'client_payment_id', v_claim.id");
    expect(body).toContain("needs_manager");
    expect(body).toContain("'expired'");
  });

  it("customer ka bill page claim form dikhata hai", () => {
    const page = fs.readFileSync(
      path.join(ROOT, "apps/web/app/(public)/m/[token]/order/[orderToken]/page.tsx"),
      "utf8",
    );
    expect(page).toContain("BillClaim");
    expect(page).toContain("loadPublicBill");

    const component = fs.readFileSync(path.join(ROOT, "apps/web/components/public/bill-claim.tsx"), "utf8");
    expect(component).toContain("Main ne pay kar diya");
    expect(component).toContain("/api/public/claims");
  });

  it("waiter board par claims panel aur badge", () => {
    const board = fs.readFileSync(path.join(ROOT, "apps/web/components/pos/waiter-board.tsx"), "utf8");
    expect(board).toContain("Payment claims");
    expect(board).toContain("Payment mili");
    expect(board).toContain("/api/pos/claims");
  });

  it("admin queue + nav + audit labels", () => {
    const nav = fs.readFileSync(path.join(ROOT, "apps/web/lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/payment-claims"');

    const audit = fs.readFileSync(path.join(ROOT, "apps/web/lib/audit/data.ts"), "utf8");
    expect(audit).toContain("claim.confirmed");
    expect(audit).toContain("claim.rejected");
    expect(audit).toContain("claim.reconciled");

    const page = fs.readFileSync(path.join(ROOT, "apps/web/app/(admin)/admin/payment-claims/page.tsx"), "utf8");
    expect(page).toContain("confirmClaimAction");
  });

  it("UI ke saare naye lafz dictionary mein hain (en + ur)", () => {
    const keys = [
      "Payment claims",
      "Main ne pay kar diya",
      "Payment mili",
      "Nahi mili",
      "Customer ne pay kiya — confirm karein",
      "Wajah",
      "wallet",
    ].filter((key) => key !== "wallet");

    for (const key of keys) {
      expect(key in ui, `missing: ${key}`).toBe(true);
      expect((ui as Record<string, { ur: string }>)[key].ur.length).toBeGreaterThan(0);
    }
  });
});

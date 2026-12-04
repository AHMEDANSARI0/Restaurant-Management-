import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  canSend,
  cartItemCount,
  cartSubtotal,
  groupByGuest,
  lineTotalMinor,
  mergeLines,
  sendPreview,
  type SharedLine,
} from "../../apps/web/lib/tables/group-cart";
import {
  UNASSIGNED_LABEL,
  everyGuestSettled,
  guestShareOf,
  guestsWithDue,
  type GuestLine,
} from "../../apps/web/lib/payments/guest-split";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

const line = (over: Partial<SharedLine> = {}): SharedLine => ({
  id: "l1",
  guestLabel: "Guest 1",
  menuItemId: "i1",
  name: "Chicken Biryani",
  unitPriceMinor: 45000,
  quantityMilli: 1000,
  note: null,
  courseNo: 1,
  ...over,
});

describe("shared cart ka hisaab", () => {
  it("line ka total quantity ke hisaab se", () => {
    expect(lineTotalMinor({ unitPriceMinor: 45000, quantityMilli: 1000 })).toBe(45000);
    expect(lineTotalMinor({ unitPriceMinor: 45000, quantityMilli: 2000 })).toBe(90000);
    expect(lineTotalMinor({ unitPriceMinor: 10000, quantityMilli: 500 })).toBe(5000);
  });

  it("poora cart: total aur item count", () => {
    const lines = [line(), line({ id: "l2", guestLabel: "Guest 2", quantityMilli: 2000 })];
    expect(cartSubtotal(lines)).toBe(135000);
    expect(cartItemCount(lines)).toBe(3);
  });

  it("khali cart bheja nahi ja sakta", () => {
    expect(canSend([])).toBe(false);
    expect(canSend([line()])).toBe(true);
  });

  it("guest ke hisaab se group", () => {
    const groups = groupByGuest([
      line({ id: "a", guestLabel: "Guest 2", unitPriceMinor: 10000 }),
      line({ id: "b", guestLabel: "Guest 1" }),
      line({ id: "c", guestLabel: "Guest 10", unitPriceMinor: 5000 }),
    ]);

    expect(groups.map((group) => group.label)).toEqual(["Guest 1", "Guest 2", "Guest 10"]);
    expect(groups[0].subtotalMinor).toBe(45000);
    expect(groups[1].subtotalMinor).toBe(10000);
  });

  it("wahi item wahi guest — ek line ban jati hai", () => {
    const merged = mergeLines([line(), line({ id: "l9" })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].quantityMilli).toBe(2000);
  });

  it("alag guest ya alag course — alag line", () => {
    expect(mergeLines([line(), line({ guestLabel: "Guest 2" })])).toHaveLength(2);
    expect(mergeLines([line(), line({ courseNo: 2 })])).toHaveLength(2);
    expect(mergeLines([line(), line({ note: "no onion" })])).toHaveLength(2);
  });

  it("send preview: kitne guest, kitne item, kitna paisa", () => {
    const preview = sendPreview([line(), line({ id: "l2", guestLabel: "Guest 2" })]);
    expect(preview).toEqual({ guests: 2, items: 2, subtotalMinor: 90000 });
  });
});

describe("guest-wise split", () => {
  const items: GuestLine[] = [
    { orderItemId: "a", guestLabel: "Guest 1", name: "Biryani", totalMinor: 45000, paidMinor: 0 },
    { orderItemId: "b", guestLabel: "Guest 1", name: "Chai", totalMinor: 5000, paidMinor: 5000 },
    { orderItemId: "c", guestLabel: "Guest 2", name: "Karahi", totalMinor: 90000, paidMinor: 30000 },
    { orderItemId: "d", guestLabel: null, name: "Raita", totalMinor: 10000, paidMinor: 0 },
  ];

  it("har guest ka total, paid aur baqi", () => {
    const shares = guestShareOf(items);
    expect(shares.map((share) => share.label)).toEqual(["Guest 1", "Guest 2", UNASSIGNED_LABEL]);

    const guest1 = shares[0];
    expect(guest1.totalMinor).toBe(50000);
    expect(guest1.paidMinor).toBe(5000);
    expect(guest1.dueMinor).toBe(45000);
    expect(guest1.settled).toBe(false);
  });

  it("jis line par label nahi — Shared mein", () => {
    const shared = guestShareOf(items).find((share) => share.label === UNASSIGNED_LABEL);
    expect(shared?.totalMinor).toBe(10000);
  });

  it("sirf jinke paisa baqi hai", () => {
    const settled: GuestLine = { orderItemId: "e", guestLabel: "Guest 3", name: "Water", totalMinor: 0, paidMinor: 0 };
    const due = guestsWithDue(guestShareOf([...items, settled]));
    expect(due.map((share) => share.label)).not.toContain("Guest 3");
  });

  it("sab ne paisa de diya", () => {
    const paid = items.map((item) => ({ ...item, paidMinor: item.totalMinor }));
    expect(everyGuestSettled(guestShareOf(paid))).toBe(true);
    expect(everyGuestSettled([])).toBe(false);
  });

  it("paid kabhi line se zyada nahi ginta", () => {
    const over: GuestLine[] = [
      { orderItemId: "x", guestLabel: "Guest 1", name: "Tea", totalMinor: 5000, paidMinor: 9000 },
    ];
    const share = guestShareOf(over)[0];
    expect(share.paidMinor).toBe(5000);
    expect(share.dueMinor).toBe(0);
    expect(share.settled).toBe(true);
  });
});

describe("database aur wiring", () => {
  const migration = read("supabase/migrations/0024_group_cart.sql");

  it("shared cart table session se bandhi hai", () => {
    expect(migration).toContain("create table if not exists public.table_cart_lines");
    expect(migration).toContain("table_session_id");
    expect(migration).toContain("foreign key (tenant_id, table_session_id)");
  });

  it("ek guest, ek item, ek note — ek hi line (qty barhti hai)", () => {
    expect(migration).toContain("unique (tenant_id, table_session_id, guest_session_id, menu_item_id, note, course_no)");
    expect(migration).toContain("do update set quantity_milli");
  });

  it("band session mein cart nahi", () => {
    expect(migration).toContain("if v_s.status <> 'open' or v_s.expires_at < now() then");
  });

  it("guest sirf apni table session ka item", () => {
    expect(migration).toContain("and table_session_id = v_session and revoked_at is null");
  });

  it("order line par guest label rehta hai", () => {
    expect(migration).toContain("alter table public.order_items add column if not exists guest_label");
  });

  it("send ek hi order banata hai aur cart khali karta hai", () => {
    const route = read("apps/web/app/api/public/cart/send/route.ts");
    expect(route).toContain("placePublicOrder");
    expect(route).toContain('rpc("cart_clear"');
    expect(route).toContain("guestLabel");
    expect(route).toContain("rateLimit");
  });

  it("cart API guest cookie ke baghair kuch nahi deta", () => {
    const route = read("apps/web/app/api/public/cart/route.ts");
    expect(route).toContain("currentGuest");
    expect(route).toContain("session_required");
  });

  it("POS payment sheet guest ke hisaab se chips dikhata hai", () => {
    const sheet = read("apps/web/components/pos/payment-sheet.tsx");
    expect(sheet).toContain("guestShareOf");
    expect(sheet).toContain('tr("By guest")');
  });

  it("public order route aur cart send ek hi rasta istemal karte hain", () => {
    expect(read("apps/web/app/api/public/orders/route.ts")).toContain("placePublicOrder");
    expect(read("apps/web/lib/public/place-order.ts")).toContain("guestLabel");
  });
});

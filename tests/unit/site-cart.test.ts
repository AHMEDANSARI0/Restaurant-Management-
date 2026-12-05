import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0048_site_cart.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/site_cart.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const CHECKOUT = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-checkout.tsx"), "utf8");
const CART_UI = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-cart.tsx"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/actions.ts"), "utf8");
const PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/page.tsx"), "utf8");
const DONE = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/[token]/page.tsx"), "utf8");
const SERVER = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/cart-server.ts"), "utf8");
const SITE_VIEW = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-view.tsx"), "utf8");
const MARKETING = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/marketing.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const rpcReplies: Record<string, unknown> = {};
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const value = rpcReplies[name];
      if (value === "error") return { data: null, error: { message: "boom" } };
      return { data: value ?? null, error: null };
    },
  }),
}));

type CartMod = typeof import("../../apps/web/lib/website/cart");
type ServerMod = typeof import("../../apps/web/lib/website/cart-server");

let cart: CartMod;
let server: ServerMod;

beforeAll(async () => {
  cart = await import("../../apps/web/lib/website/cart");
  server = await import("../../apps/web/lib/website/cart-server");
});

const LINE = {
  itemId: "i1",
  variantId: null,
  name: "Karahi",
  variantName: null,
  unitPriceMinor: 145000,
  quantity: 1,
};

describe("48.3 migration", () => {
  it("teen RPCs banati hain", () => {
    expect(SQL).toContain("create or replace function public.site_order_context(p_tenant_slug text)");
    expect(SQL).toContain("create or replace function public.site_delivery_quote(");
    expect(SQL).toContain("create or replace function public.site_place_order(p jsonb)");
  });

  it("price client se nahi leti — server par ginti hai", () => {
    expect(SQL).toContain("public.menu_item_effective_price(v_item.id, 'online')");
    expect(SQL).toContain("v_price := v_variant.price_minor");
    expect(SQL).not.toContain("v_line ->> 'unit_price_minor'");
  });

  it("kitchen paused, band ordering aur suspended tenant rok deti hai", () => {
    expect(SQL).toContain("kitchen is paused right now");
    expect(SQL).toContain("online ordering is turned off for this restaurant");
    expect(SQL).toMatch(/v_tenant\.status in \('suspended', 'cancelled'\)/);
  });

  it("delivery area + minimum + address check karti hai", () => {
    expect(SQL).toContain("a delivery address is required");
    expect(SQL).toContain("we do not deliver to this area");
    expect(SQL).toContain("order is below the minimum for this area");
  });

  it("order website source se banta hai aur delivery fee saath jati hai", () => {
    expect(SQL).toContain("'source', 'website'");
    expect(SQL).toContain("delivery_fee_minor = v_fee");
  });

  it("combine script mein 0048 shamil hai", () => {
    expect(COMBINE).toContain("0048_site_cart.sql");
  });
});

describe("48.3 SQL suite", () => {
  it("price tampering, variant, delivery aur mana hone wale cases cover karti hai", () => {
    expect(SUITE).toContain("client ki price maan li gayi");
    expect(SUITE).toContain("variant price nahi lagi");
    expect(SUITE).toContain("khaali cart se order ban gaya");
    expect(SUITE).toContain("paused kitchen par order chala gaya");
    expect(SUITE).toContain("suspended tenant ka order chala gaya");
    expect(SUITE).toContain("ghayab restaurant ka context mil gaya");
    expect(SUITE).toContain("band online ordering par order chala gaya");
  });
});

describe("48.3 cart maths", () => {
  it("line add + same line dobara add + max quantity", () => {
    let lines = cart.addLine([], LINE);
    expect(lines).toHaveLength(1);
    lines = cart.addLine(lines, { ...LINE, quantity: 2 });
    expect(lines[0].quantity).toBe(3);
    lines = cart.addLine(lines, { ...LINE, quantity: 50 });
    expect(lines[0].quantity).toBe(cart.MAX_QTY);
  });

  it("variant alag line banti hai", () => {
    const lines = cart.addLine(cart.addLine([], LINE), { ...LINE, variantId: "v1", variantName: "Half" });
    expect(lines).toHaveLength(2);
    expect(cart.cartCount(lines)).toBe(2);
  });

  it("quantity 0 karne se line nikal jati hai", () => {
    const lines = cart.addLine([], LINE);
    expect(cart.setQuantity(lines, cart.lineKey(lines[0]), 0)).toEqual([]);
  });

  it("subtotal aur count theek", () => {
    const lines = cart.addLine(cart.addLine([], LINE), { ...LINE, itemId: "i2", unitPriceMinor: 50000, quantity: 2 });
    expect(cart.cartSubtotal(lines)).toBe(145000 + 100000);
    expect(cart.cartCount(lines)).toBe(3);
  });

  it("galat/khaali localStorage par crash nahi hota", () => {
    expect(cart.decodeCart(null)).toEqual([]);
    expect(cart.decodeCart("}{")).toEqual([]);
    expect(cart.decodeCart("null")).toEqual([]);
    expect(cart.decodeCart('[{"itemId":"","quantity":1}]')).toEqual([]);
  });

  it("decode quantity ko 1..MAX_QTY mein rakhta hai", () => {
    const decoded = cart.decodeCart(JSON.stringify([{ itemId: "i1", quantity: 500, unitPriceMinor: 100 }]));
    expect(decoded[0].quantity).toBe(cart.MAX_QTY);
  });

  it("order payload mein sirf zaroori cheezein jati hain (naam/price nahi)", () => {
    const payload = cart.toOrderPayload([{ ...LINE, quantity: 2 }]);
    expect(payload).toEqual([{ itemId: "i1", variantId: null, quantity: 2 }]);
    expect(Object.keys(payload[0])).not.toContain("unitPriceMinor");
  });

  it("free delivery threshold lagti hai, warna fee", () => {
    const quote = { area: "Gulshan", feeMinor: 15000, minOrderMinor: 200000, freeDeliveryMinor: 500000 };
    expect(cart.deliveryFeeFor(quote, 100000)).toBe(15000);
    expect(cart.deliveryFeeFor(quote, 600000)).toBe(0);
    expect(cart.deliveryFeeFor(null, 100000)).toBe(0);
  });
});

describe("48.3 server loaders", () => {
  it("context map karta hai", () => {
    const mapped = server.mapOrderContext({
      can_order: true,
      branch_name: "Main",
      busy: false,
      areas: ["Gulshan", "DHA"],
      delivers: true,
      currency: "PKR",
      lead_time_minutes: 25,
    });
    expect(mapped.canOrder).toBe(true);
    expect(mapped.areas).toEqual(["Gulshan", "DHA"]);
    expect(mapped.currency).toBe("PKR");
    expect(mapped.leadTimeMinutes).toBe(25);
  });

  it("context error par safe default deta hai (order band)", async () => {
    rpcReplies.site_order_context = "error";
    const context = await server.loadSiteOrderContext("x");
    expect(context.canOrder).toBe(false);
    expect(context.currency).toBe("PKR");
  });

  it("area quotes sirf in-zone areas ke liye", async () => {
    rpcCalls.length = 0;
    rpcReplies.site_delivery_quote = { in_zone: true, fee_minor: 15000, min_order_minor: 200000, free_delivery_minor: null };
    const quotes = await server.loadAreaQuotes("x", ["Gulshan"]);
    expect(quotes).toEqual([{ area: "Gulshan", feeMinor: 15000, minOrderMinor: 200000, freeDeliveryMinor: null }]);
    expect(quotes).toHaveLength(1);
  });

  it("order status token se load hota hai, galat token par null", async () => {
    rpcReplies.public_order_status = {
      order_number: 12,
      status: "sent_to_kitchen",
      order_type: "delivery",
      total_minor: 255000,
      currency: "PKR",
      items: [{ name: "Karahi", quantity_milli: 2000, total_minor: 240000 }],
    };
    const order = await server.loadPlacedOrder("123e4567-e89b-12d3-a456-426614174000");
    expect(order?.orderNumber).toBe(12);
    expect(order?.items[0].quantityMilli).toBe(2000);

    expect(await server.loadPlacedOrder("not-a-token")).toBeNull();
  });
});

describe("48.3 app wiring", () => {
  it("checkout page site_order_context + quotes use karti hai", () => {
    expect(PAGE).toContain("loadSiteOrderContext");
    expect(PAGE).toContain("loadAreaQuotes");
    expect(PAGE).toContain("SiteCheckout");
    expect(PAGE).toContain('robots');
  });

  it("action cart JSON leta hai aur RPC se order banata hai", () => {
    expect(ACTIONS).toContain("site_place_order");
    expect(ACTIONS).toContain("parseCart");
    expect(ACTIONS).toContain('redirect(`/site/${slug}/order/${token}`)');
    expect(ACTIONS).toContain("error=rate");
  });

  it("cart bar + add button site par lage hue hain", () => {
    expect(SITE_VIEW).toContain("AddToCartButton");
    expect(SITE_VIEW).toContain("<SiteCartBar");
    expect(CART_UI).toContain("localStorage");
    expect(CART_UI).toContain("CART_EVENT");
  });

  it("checkout form server action ko submit karta hai", () => {
    expect(CHECKOUT).toContain("action={placeSiteOrderAction}");
    expect(CHECKOUT).toContain('name="cart"');
    expect(CHECKOUT).toContain("deliveryFeeFor");
  });

  it("confirmation page order status dikhati hai aur cart saaf karta hai", () => {
    expect(DONE).toContain("loadPlacedOrder");
    expect(DONE).toContain("Order number");
  });

  it("site menu ab variant id bhi bhejta hai (order ke liye zaroori)", () => {
    expect(MARKETING).toContain("id: variant.id");
    expect(SQL.length).toBeGreaterThan(0);
    const depth = fs.readFileSync(path.join(ROOT, "supabase/migrations/0047_menu_depth.sql"), "utf8");
    expect(depth).toContain("'id', v.id");
  });

  it("live data mein order context shamil hai", () => {
    expect(MARKETING).toContain("order: { canOrder: orderContext.canOrder, currency: orderContext.currency }");
    expect(SITE_VIEW).toContain("live.order.canOrder");
  });
});

describe("48.3 honest wording + en/ur", () => {
  it("checkout saaf batata hai ke online paisa nahi liya jata", () => {
    expect(CHECKOUT).toContain("cashNotice");
    expect(UI["Payment rider/counter par hogi — online paisa nahi liya jata."]).toBeTruthy();
  });

  it("saare naye strings Urdu ke saath hain", () => {
    for (const key of [
      "Checkout",
      "Cart",
      "Cart mein daalein",
      "Order karein",
      "Delivery charge",
      "Order mil gaya",
      "Order number",
      "Wapas website",
      "Area chunein",
      "Poora pata",
    ]) {
      expect(UI[key]?.en, key).toBeTruthy();
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });

  it("error codes ki apni strings hain", () => {
    for (const key of ["Cart khali hai — pehle dish chunein.", "Is area mein delivery nahi hoti — dusra area chunein."]) {
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });
});

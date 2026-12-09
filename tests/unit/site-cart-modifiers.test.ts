import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0051_site_cart_modifiers.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/site_cart_modifiers.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const CART_UI = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-cart.tsx"), "utf8");
const SITE_VIEW = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-view.tsx"), "utf8");
const CHECKOUT = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-checkout.tsx"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/actions.ts"), "utf8");
const MARKETING = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/marketing.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

type CartMod = typeof import("../../apps/web/lib/website/cart");
let cart: CartMod;

beforeAll(async () => {
  cart = await import("../../apps/web/lib/website/cart");
});

const MOD = (optionId: string, priceDeltaMinor = 0) => ({ optionId, name: optionId.toUpperCase(), priceDeltaMinor });

const LINE = {
  itemId: "i1",
  variantId: null,
  name: "Karahi",
  variantName: null,
  unitPriceMinor: 100000,
  quantity: 1,
  modifiers: [] as { optionId: string; name: string; priceDeltaMinor: number }[],
};

describe("48.7 cart maths", () => {
  it("options line ki qeemat mein jur jate hain", () => {
    const line = { ...LINE, modifiers: [MOD("o1", 15000), MOD("o2", 5000)] };
    expect(cart.lineTotalMinor(line)).toBe(120000);
    expect(cart.lineTotalMinor({ ...line, quantity: 2 })).toBe(240000);
  });

  it("subtotal modifiers ke saath ginti hai", () => {
    const lines = [
      { ...LINE, modifiers: [MOD("o1", 15000)] },
      { ...LINE, itemId: "i2", quantity: 2, modifiers: [] },
    ];
    expect(cart.cartSubtotal(lines)).toBe(115000 + 200000);
  });

  it("aik hi dish do options ke saath do alag lines hain", () => {
    const a = { ...LINE, modifiers: [MOD("o1")] };
    const b = { ...LINE, modifiers: [MOD("o2")] };
    expect(cart.lineKey(a)).not.toBe(cart.lineKey(b));

    const merged = cart.addLine(cart.addLine([], a), b);
    expect(merged).toHaveLength(2);
  });

  it("bilkul wohi options dobara daalein to quantity barhti hai", () => {
    const a = { ...LINE, modifiers: [MOD("o1"), MOD("o2")] };
    const again = { ...a, modifiers: [MOD("o2"), MOD("o1")] };
    const merged = cart.addLine([a], again);
    expect(merged).toHaveLength(1);
    expect(merged[0].quantity).toBe(2);
  });

  it("options ki tarteeb se key nahi badalti", () => {
    expect(cart.modifierSignature([MOD("o2"), MOD("o1")])).toBe(cart.modifierSignature([MOD("o1"), MOD("o2")]));
  });

  it("line badalne par purani hatti hai aur nayi key par jaati hai", () => {
    const original = { ...LINE, quantity: 2, modifiers: [MOD("o1")] };
    const edited = { ...original, modifiers: [MOD("o2")] };
    const next = cart.replaceLine([original], cart.lineKey(original), edited);
    expect(next).toHaveLength(1);
    expect(next[0].modifiers.map((m) => m.optionId)).toEqual(["o2"]);
    expect(next[0].quantity).toBe(2);
  });

  it("badalne par wohi line maujood ho to quantity jur jati hai", () => {
    const keep = { ...LINE, quantity: 1, modifiers: [MOD("o2")] };
    const original = { ...LINE, quantity: 2, modifiers: [MOD("o1")] };
    const next = cart.replaceLine([keep, original], cart.lineKey(original), { ...original, modifiers: [MOD("o2")] });
    expect(next).toHaveLength(1);
    expect(next[0].quantity).toBe(3);
  });

  it("purana cart (bina modifiers) bhi khulta hai", () => {
    const decoded = cart.decodeCart(JSON.stringify([{ itemId: "i1", quantity: 2, unitPriceMinor: 100 }]));
    expect(decoded[0].modifiers).toEqual([]);
  });

  it("ganda modifiers data saaf ho jata hai (duplicate/khali id)", () => {
    const decoded = cart.decodeCart(
      JSON.stringify([
        { itemId: "i1", quantity: 1, modifiers: [{ optionId: "o1" }, { optionId: "o1" }, { optionId: "" }, null, 5] },
      ]),
    );
    expect(decoded[0].modifiers).toHaveLength(1);
  });

  it("payload mein options jate hain, magar khaali ho to key nahi", () => {
    const withMods = cart.toOrderPayload([{ ...LINE, modifiers: [MOD("o1", 15000)] }]);
    expect(withMods[0].modifierOptionIds).toEqual(["o1"]);

    const plain = cart.toOrderPayload([LINE]);
    expect(plain[0]).not.toHaveProperty("modifierOptionIds");
    expect(Object.keys(plain[0])).not.toContain("unitPriceMinor");
  });
});

describe("48.7 migration", () => {
  it("site_menu modifiers deta hai", () => {
    expect(SQL).toContain("'modifiers', coalesce((");
    expect(SQL).toContain("public.item_modifier_groups l");
    expect(SQL).toContain("'price_delta_minor', o.price_delta_minor");
  });

  it("site_place_order options khud check karta hai", () => {
    expect(SQL).toContain("a selected option is not available right now");
    expect(SQL).toContain("a selected option does not belong to this dish");
    expect(SQL).toContain("a required choice is missing for %");
    expect(SQL).toContain("too many choices for %");
    expect(SQL).toContain("the same option was selected twice");
  });

  it("price delta server par judta hai aur modifiers order par likhe jate hain", () => {
    expect(SQL).toContain("v_mod_delta := v_mod_delta + coalesce(v_opt.price_delta_minor, 0)");
    expect(SQL).toContain("'modifiers', v_mods");
    expect(SQL).toContain("v_subtotal := v_subtotal + ((v_price + v_mod_delta) * v_qty)");
  });

  it("combine script mein 0051 shamil hai", () => {
    expect(COMBINE).toContain("0051_site_cart_modifiers.sql");
  });

  it("SQL suite price, ownership, min/max aur duplicate test karti hai", () => {
    expect(SUITE).toContain("required choice ke baghair order ban gaya");
    expect(SUITE).toContain("modifier ka price nahi juda");
    expect(SUITE).toContain("doosri dish ka option qabool ho gaya");
    expect(SUITE).toContain("max_select se zyada options qabool ho gaye");
    expect(SUITE).toContain("aik hi option do dafa chala");
    expect(SUITE).toContain("unavailable option qabool ho gaya");
  });
});

describe("48.7 UI wiring", () => {
  it("menu item ke saath options aate hain", () => {
    expect(MARKETING).toContain("modifiers: (row.modifiers ?? [])");
    expect(SITE_VIEW).toContain("modifiers={item.modifiers}");
    expect(SITE_VIEW).toContain("modifierGroups=");
  });

  it("options chunne ki sheet min/max maanti hai", () => {
    expect(CART_UI).toContain("export function SiteModifierSheet");
    expect(CART_UI).toContain("current.length >= group.maxSelect");
    expect(CART_UI).toContain("missing.length > 0");
    expect(CART_UI).toContain('type={group.maxSelect === 1 && group.isRequired ? "radio" : "checkbox"}');
  });

  it("cart mein line badalne ka button hai", () => {
    expect(CART_UI).toContain("export function SiteCartBar");
    expect(CART_UI).toContain("replaceLine(lines, lineKey(editingLine)");
    expect(CART_UI).toContain("setEditing(key)");
  });

  it("checkout par modifiers nazar aate hain aur total sahi hai", () => {
    expect(CHECKOUT).toContain("line.modifiers.map");
    expect(CHECKOUT).toContain("lineTotalMinor(line)");
  });

  it("action options ko validate kar ke RPC ko bhejta hai", () => {
    expect(ACTIONS).toContain("function optionIdsOf");
    expect(ACTIONS).toContain("modifierOptionIds: optionIdsOf(row)");
  });

  it("naye strings dono zubanon mein hain", () => {
    for (const key of ["Options chunein", "Is dish ke saath kya chahiye", "Lazmi", "Marzi", "Badlein", "Wapas"]) {
      expect(UI[key]?.en, key).toBeTruthy();
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });
});

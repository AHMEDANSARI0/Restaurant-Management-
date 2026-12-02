import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Phase 19 — POS phone par.
 *
 * Waiter phone se order le: menu tap kare, neeche chhoti patti par total dikhe,
 * aur cart ek slide-up sheet mein khule. Desktop par wahi cart side panel rehta
 * hai — code do jagah nahi likha jata (ek hi <aside>).
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const TERMINAL = fs.readFileSync(path.join(ROOT, "components/pos/pos-terminal.tsx"), "utf8");
const POS_PAGE = fs.readFileSync(path.join(ROOT, "app/(pos)/pos/page.tsx"), "utf8");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

describe("cart ek hi jagah likha hai", () => {
  it("sirf ek cart panel hai (mobile sheet + desktop panel same element)", () => {
    const asides = TERMINAL.match(/<aside/g) ?? [];
    expect(asides.length).toBe(1);
    expect(TERMINAL).toContain("lg:static");
  });

  it("mobile par sheet neeche se upar aati hai", () => {
    expect(TERMINAL).toContain("fixed inset-x-0 bottom-0 z-40");
    expect(TERMINAL).toContain("rounded-t-2xl");
    expect(TERMINAL).toContain("translate-y-full");
    expect(TERMINAL).toContain("cartOpen ? \"translate-y-0\" : \"translate-y-full\"");
    expect(TERMINAL).toContain("lg:translate-y-0");
  });
});

describe("mobile bottom bar", () => {
  it("total aur View cart button hamesha nazar aate hain", () => {
    expect(TERMINAL).toContain('lg:hidden');
    expect(TERMINAL).toContain('tr("View cart")');
    expect(TERMINAL).toMatch(/money\(totals\?\.totalMinor \?\? 0\)/);
  });

  it("bar sirf mobile par hai aur safe-area ka khayal rakhta hai", () => {
    expect(TERMINAL).toContain("env(safe-area-inset-bottom)");
    const bar = TERMINAL.slice(TERMINAL.indexOf("fixed inset-x-0 bottom-0 z-30"), TERMINAL.indexOf("<aside"));
    expect(bar).toContain("lg:hidden");
    expect(bar).toContain('onClick={() => setCartOpen(true)}');
  });

  it("content ke neeche jagah chhodi gayi hai taake bar kuch na dhake", () => {
    expect(TERMINAL).toContain("pb-28");
    expect(TERMINAL).toContain("lg:pb-3");
  });
});

describe("sheet ka behaviour", () => {
  it("Esc se band hoti hai", () => {
    expect(TERMINAL).toContain('event.key === "Escape"');
    expect(TERMINAL).toContain("setCartOpen(false)");
  });

  it("khuli ho to peeche ka page scroll nahi hota", () => {
    expect(TERMINAL).toContain("document.body.style.overflow = \"hidden\"");
    expect(TERMINAL).toContain("document.body.style.overflow = previous");
  });

  it("order jate hi sheet khud band ho jati hai", () => {
    const submit = TERMINAL.slice(TERMINAL.indexOf("const submitOrder"));
    expect(submit).toContain("setCartOpen(false)");
  });

  it("band karne ka button (mobile) aur handle mojood hai", () => {
    expect(TERMINAL).toContain("aria-label={tr(\"Close cart\")}");
    expect(TERMINAL).toContain("mx-auto h-1.5 w-10 shrink-0 rounded-full bg-border lg:hidden");
    expect(TERMINAL).toContain('aria-label={tr("Order (bill)")}');
  });

  it("sheet ke andar cart scroll hota hai (page nahi)", () => {
    expect(TERMINAL).toContain("overflow-y-auto overscroll-contain");
  });
});

describe("phone par tap targets", () => {
  it("menu item bara hai aur dabane par halka effect", () => {
    expect(TERMINAL).toContain("min-h-[104px]");
    expect(TERMINAL).toContain("active:scale-[0.99]");
  });

  it("− / + aur bhejne wale button 44px se bade hain", () => {
    expect(TERMINAL).toContain("h-11 w-11");
    expect(TERMINAL).toContain("min-h-[52px]");
    expect(TERMINAL).toContain("min-h-[48px] px-4");
  });

  it("POS header phone par chhota hai (sirf icons + badi screen par naam)", () => {
    expect(POS_PAGE).toContain("hidden sm:inline");
    expect(POS_PAGE).toContain('aria-label={tr("Kitchen screen")}');
    expect(POS_PAGE).toContain('aria-label={tr("End shift")}');
    expect(POS_PAGE).toContain("hidden text-xs text-muted-foreground sm:block");
  });
});

describe("labels bilingual", () => {
  it("naye keys dictionary mein hain (en + ur)", () => {
    for (const key of ["View cart", "Close cart", "items", "Order (bill)", "Send to kitchen"]) {
      expect(ui[key]?.en, key).toBeTruthy();
      expect(ui[key]?.ur, key).toBeTruthy();
    }
  });

  it("POS text hardcoded nahi — tr() se aata hai", () => {
    for (const key of ["View cart", "Close cart", "items"]) {
      expect(TERMINAL).toContain(`tr("${key}")`);
    }
  });
});

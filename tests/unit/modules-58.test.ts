import { describe, expect, it } from "vitest";
import { filterAdminNav, isNavItemVisible, moduleImpact, bestModuleFor } from "@/lib/modules/nav-filter";
import { ADMIN_NAV, buildAdminNav } from "@/lib/nav/admin-nav";
import { MODULE_CODES, moduleDefinition, modulesForHint } from "@/lib/modules/registry";

/**
 * Phase 58 — entitlements se nav.
 *
 * Niyam: jo module plan mein nahi, us ka link sidebar mein nahi. Frozen modules
 * (website/QR/campaigns) entitlement se on bhi ho jayein to POS nav mein naye link
 * nahi banate — owner ka faisla.
 */

const none = () => false;
const all = () => true;

describe("nav filter", () => {
  it("module off ho to uska link chhup jata hai", () => {
    expect(isNavItemVisible("/admin/deals", none)).toBe(false);
    expect(isNavItemVisible("/admin/deals", all)).toBe(true);
  });

  it("core screens hamesha dikhte hain", () => {
    expect(isNavItemVisible("/admin", none)).toBe(true);
    expect(isNavItemVisible("/admin/reports", none)).toBe(true);
  });

  it("core admin screens admin module ke saath chalti hain", () => {
    expect(isNavItemVisible("/admin/settings", none)).toBe(false);
    expect(isNavItemVisible("/admin/settings", (code) => code === "admin")).toBe(true);
    expect(isNavItemVisible("/admin/menu", (code) => code === "admin")).toBe(true);
  });

  it("gift cards aur printers naye module hints se band hote hain", () => {
    expect(isNavItemVisible("/admin/gift-cards", none)).toBe(false);
    expect(isNavItemVisible("/admin/print", none)).toBe(false);
    expect(isNavItemVisible("/admin/print", (code) => code === "printing")).toBe(true);
  });

  it("khali group nav se nikal jata hai", () => {
    const filtered = filterAdminNav(ADMIN_NAV, (code) => code === "reports");
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.some((group) => group.items.some((item) => item.href === "/admin/deals"))).toBe(false);
    expect(filtered.every((group) => group.items.length > 0)).toBe(true);
  });

  it("buildAdminNav bina filter ke poora nav deta hai (purane callers)", () => {
    const full = buildAdminNav((text) => text);
    const count = full.reduce((total, group) => total + group.items.length, 0);
    const expected = ADMIN_NAV.reduce((total, group) => total + group.items.length, 0);
    expect(count).toBe(expected);
  });

  it("moduleImpact batata hai module se kitne link band hote hain", () => {
    const impact = moduleImpact(ADMIN_NAV, []);
    const deals = impact.find((row) => row.code === "deals");
    expect(deals?.links).toBeGreaterThan(0);
    expect(deals?.visible).toBe(false);
  });

  it("sab se specific prefix jeetta hai", () => {
    // branch prices kisi feature module se bandhi nahi — sirf core admin ke saath
    expect(bestModuleFor("/admin/menu/branch-prices", MODULE_CODES)).toBe("admin");
    expect(bestModuleFor("/admin/reports/xz", MODULE_CODES)).toBe("reports");
  });
});

describe("registry", () => {
  it("deals ke dono screens issue karte hain module", () => {
    expect(modulesForHint("/admin/deals").length).toBeGreaterThan(0);
    expect(moduleDefinition("deals").hint).toContain("/admin/deals");
    expect(moduleDefinition("gift_cards").hint).toContain("/admin/gift-cards");
    expect(moduleDefinition("printing").hint).toContain("/admin/print");
  });

  it("frozen module frozen hi rehta hai", () => {
    expect(moduleDefinition("campaigns").frozen).toBe(true);
    expect(moduleDefinition("reviews").frozen).toBe(true);
    expect(moduleDefinition("deals").frozen).toBe(false);
  });
});

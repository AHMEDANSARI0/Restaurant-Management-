import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ADMIN_NAV, adminNavItemCount, buildAdminNav } from "../../apps/web/lib/nav/admin-nav";
import {
  ADMIN_ROLES,
  canUseAdmin,
  homeForRole,
  isStaffRole,
  staffCanOpen,
  visibleNavGroups,
} from "../../apps/web/lib/auth/roles";
import { DEFAULT_THEME, SAMPLE_THEMES } from "../../packages/theme-tokens/src/index";

/**
 * Phase 18 — halka shell, chhoti sidebar, aur role ke hisaab se screen.
 *
 * Waiter ko sirf POS/KDS dikhta hai: na dashboard, na paisa, na reports.
 * Sidebar mein koi description nahi — bas icon + naam, groups dropdown mein.
 */

const ROOT = path.resolve(__dirname, "../../apps/web");
const SHELL = fs.readFileSync(path.join(ROOT, "components/app-shell.tsx"), "utf8");
const ADMIN_LAYOUT = fs.readFileSync(path.join(ROOT, "app/(admin)/admin/layout.tsx"), "utf8");
const MIDDLEWARE = fs.readFileSync(path.join(ROOT, "middleware.ts"), "utf8");
const GLOBALS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

const tr = (key: string) => ui[key]?.en ?? key;

describe("role gate — waiter admin nahi dekhta", () => {
  it("sirf owner aur manager admin use kar sakte hain", () => {
    expect([...ADMIN_ROLES]).toEqual(["owner", "manager"]);
    expect(canUseAdmin("owner")).toBe(true);
    expect(canUseAdmin("manager")).toBe(true);
    for (const role of ["waiter", "cashier", "kitchen", "rider", "customer", "", null, undefined]) {
      expect(canUseAdmin(role as never), `${role} ko admin nahi milna chahiye`).toBe(false);
    }
  });

  it("staff roles pehchane jate hain", () => {
    expect(isStaffRole("waiter")).toBe(true);
    expect(isStaffRole("kitchen")).toBe(true);
    expect(isStaffRole("owner")).toBe(false);
  });

  it("har role ka apna ghar hai", () => {
    expect(homeForRole("owner")).toBe("/admin");
    expect(homeForRole("manager")).toBe("/admin");
    expect(homeForRole("waiter")).toBe("/waiter"); // Phase 27
    expect(homeForRole("cashier")).toBe("/pos");
    expect(homeForRole("kitchen")).toBe("/kds");
    expect(homeForRole("platform_admin")).toBe("/platform");
    expect(homeForRole("unknown-role")).toBe("/pos");
    // /admin kabhi fallback nahi — warna redirect loop ban jata hai
    expect(homeForRole("rider")).toBe("/pos");
  });

  it("kitchen wala /waiter nahi khol sakta (sirf apna KDS)", () => {
    expect(staffCanOpen("kitchen", "/waiter")).toBe(false);
    expect(staffCanOpen("kitchen", "/kds")).toBe(true);
  });

  it("waiter ke liye /admin ka koi bhi page band hai", () => {
    for (const blocked of ["/admin", "/admin/reports", "/admin/pnl", "/admin/customers/abc", "/admin/settings"]) {
      expect(staffCanOpen("waiter", blocked), blocked).toBe(false);
    }
  });

  it("waiter POS, shift aur print khole sakta hai", () => {
    for (const allowed of ["/pos", "/pos/", "/shift", "/print/receipt/123", "/waiter"]) {
      expect(staffCanOpen("waiter", allowed), allowed).toBe(true);
    }
  });

  it("kitchen sirf KDS/print dekhta hai", () => {
    expect(staffCanOpen("kitchen", "/kds")).toBe(true);
    expect(staffCanOpen("kitchen", "/print/kot/1")).toBe(true);
    expect(staffCanOpen("kitchen", "/pos")).toBe(false);
    expect(staffCanOpen("kitchen", "/admin")).toBe(false);
  });

  it("admin layout khud bhi role check karta hai (middleware par bharosa nahi)", () => {
    expect(ADMIN_LAYOUT).toContain("getActor()");
    expect(ADMIN_LAYOUT).toContain("canUseAdmin(actor.role)");
    expect(ADMIN_LAYOUT).toContain("homeForRole(actor.role)");
  });

  it("middleware PIN session ko staff path par rakhta hai", () => {
    expect(MIDDLEWARE).toContain("staffCanOpen(pinRole, pathname)");
    expect(MIDDLEWARE).toContain("homeForRole(pinRole)");
  });

  it("non-admin ko koi admin nav group nahi milta", () => {
    expect(visibleNavGroups(ADMIN_NAV, "owner")).toHaveLength(ADMIN_NAV.length);
    expect(visibleNavGroups(ADMIN_NAV, "waiter")).toEqual([]);
  });
});

describe("compact sidebar", () => {
  it("kisi item par description render nahi hoti (sirf hover tooltip)", () => {
    expect(SHELL).not.toMatch(/item\.hint\s*&&/);
    expect(SHELL).not.toContain("text-[11px] leading-tight");
    expect(SHELL).toContain("title={item.hint}");
  });

  it("items ek line ke hain — icon + naam", () => {
    expect(SHELL).toMatch(/flex items-center gap-2\.5 rounded-md px-2\.5 py-2 text-\[13px\]/);
  });

  it("har group ek dropdown hai, sirf pehla khula", () => {
    expect(SHELL).toContain("<details");
    expect(SHELL).toContain("side-group");
    const nav = buildAdminNav(tr);
    expect(nav[0].defaultOpen).toBe(true);
    expect(nav.slice(1).every((group) => !group.defaultOpen)).toBe(true);
  });

  it("sidebar patli hai (64 tak), poori screen nahi leti", () => {
    expect(SHELL).toContain("w-56");
    expect(SHELL).not.toContain("md:w-64");
  });

  it("mobile par sidebar ki jagah dropdown menu aata hai", () => {
    expect(SHELL).toContain("md:hidden");
    expect(SHELL).toContain("hidden w-56");
    expect(SHELL).toContain('name="menu"');
    expect(SHELL).toContain("menuLabel");
  });

  it("logout header mein icon button hai (page ke andar nahi)", () => {
    expect(ADMIN_LAYOUT).toContain('name="log-out"');
    expect(ADMIN_LAYOUT).not.toContain('className="mb-4 flex justify-end"');
  });

  it("nav data mein saare areas hain aur har item translate hota hai", () => {
    expect(adminNavItemCount()).toBe(56); // 60: +inventory wastage · 58: +4 · 57: +security · 58: +printers/deals/gift-cards/alerts/branch-prices
    const ids = (source: string) => source;
    const nav = buildAdminNav(ids);
    for (const group of nav) {
      expect(group.title.length).toBeGreaterThan(1);
      for (const item of group.items) {
        expect(item.label.length).toBeGreaterThan(1);
        expect(item.label).not.toBe(item.href);
        expect(ui[item.label], `dictionary missing: ${item.label}`).toBeTruthy();
      }
    }
  });

  it("har group ka title dictionary mein hai", () => {
    for (const group of ADMIN_NAV) {
      expect(ui[group.title]?.en, group.title).toBeTruthy();
      expect(ui[group.title]?.ur, group.title).toBeTruthy();
    }
  });

  it("mobile menu ka label dictionary mein hai", () => {
    expect(ADMIN_LAYOUT).toContain('tr("Open menu")');
    expect(ui["Open menu"]?.en).toBe("Open menu");
    expect(ui["Open menu"]?.ur).toBeTruthy();
  });
});

describe("light minimal theme", () => {
  const minimal = SAMPLE_THEMES[DEFAULT_THEME];

  it("default theme minimal hai", () => {
    expect(DEFAULT_THEME).toBe("minimal");
  });

  it("white background, near-black text, halke borders", () => {
    expect(minimal.colors.background).toBe("#ffffff");
    expect(minimal.colors.card).toBe("#ffffff");
    expect(minimal.colors.foreground).toBe("#111827");
    expect(minimal.colors.border).toBe("#e5e7eb");
    expect(minimal.radius).toBe("0.5rem");
  });

  it("koi cream/amber tint nahi (purana classic alag theme hai)", () => {
    expect(minimal.colors.background).not.toBe("#fffbeb");
    expect(minimal.colors.primary.toLowerCase()).not.toContain("b45309");
    expect(SAMPLE_THEMES.classic.colors.background).toBe("#fffbeb");
  });

  it("globals.css ka :root bhi minimal hai (SSR par bhi saaf)", () => {
    const root = GLOBALS.slice(GLOBALS.indexOf(":root {"), GLOBALS.indexOf("}", GLOBALS.indexOf(":root {")));
    expect(root).toContain("--background: #ffffff;");
    expect(root).toContain("--primary: #111827;");
    expect(root).toContain("--radius: 0.5rem;");
    expect(root).not.toContain("#fffbeb");
  });

  it("mobile par tables page ko chauda nahi karti", () => {
    expect(GLOBALS).toContain("main table");
    expect(GLOBALS).toContain("overflow-x: auto");
  });
});

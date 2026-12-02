import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Icon, iconExists } from "../../apps/web/components/icons";
import { ADMIN_NAV } from "../../apps/web/lib/nav/admin-nav";

const ROOT = path.resolve(__dirname, "../../apps/web");
const ICONS_FILE = fs.readFileSync(path.join(ROOT, "components/icons.tsx"), "utf8");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

/**
 * Phase 16.1 — emoji ki jagah SVG icons.
 *
 * Emoji har phone/OS par different dikhta hai, print mein kabhi black & white
 * ho jata hai, aur screen reader use shor ki tarah padhta hai. Isliye UI mein
 * sirf apne SVG icons (components/icons.tsx) hain. Ye test us baat ko lock
 * karta hai aur icon-label ka mel bhi check karta hai.
 */

/** Emoji code points (arrows → ← aur harf − in mein shamil nahi hain). */
const EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/u;

/** Icon names jo icons.tsx ke registry mein hain. */
function registryNames(): string[] {
  const block = ICONS_FILE.slice(ICONS_FILE.indexOf("const PATHS"), ICONS_FILE.indexOf("export type IconName"));
  return [...block.matchAll(/^\s{2}"?([a-z-]+)"?:/gm)].map((m) => m[1]);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const SOURCE_FILES = [
  ...walk(path.join(ROOT, "app")),
  ...walk(path.join(ROOT, "components")),
  ...walk(path.join(ROOT, "lib")),
];

describe("icon registry", () => {
  it("has icons registered", () => {
    expect(registryNames().length).toBeGreaterThan(30);
  });

  it("every registered icon renders an SVG", () => {
    for (const name of registryNames()) {
      expect(iconExists(name), `missing icon: ${name}`).toBe(true);
      const element = Icon({ name: name as never }) as unknown as { props: { children: unknown } };
      expect(element, `icon ${name} rendered nothing`).toBeTruthy();
      expect(element.props.children, `icon ${name} has no path data`).toBeTruthy();
    }
  });

  it("uses currentColor so icons follow the theme", () => {
    expect(ICONS_FILE).toContain('stroke="currentColor"');
    expect(ICONS_FILE).toContain('fill="none"');
  });

  it("is hidden from screen readers (label text is the real content)", () => {
    expect(ICONS_FILE).toContain('aria-hidden="true"');
    expect(ICONS_FILE).toContain('focusable="false"');
  });

  it("unknown icon names render nothing instead of crashing", () => {
    expect(Icon({ name: "not-a-real-icon" as never })).toBeNull();
  });
});

describe("no emoji in the product UI", () => {
  it("source files have no emoji code points", () => {
    const offenders: string[] = [];
    for (const file of SOURCE_FILES) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (EMOJI.test(line)) offenders.push(`${path.relative(ROOT, file)}:${index + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("dictionary keys and values have no emoji", () => {
    const offenders = Object.entries(ui)
      .filter(([key, value]) => EMOJI.test(key) || EMOJI.test(value.en) || EMOJI.test(value.ur))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("only icons.tsx defines SVG markup for UI icons", () => {
    const strays = SOURCE_FILES.filter((file) => {
      if (file.endsWith(path.join("components", "icons.tsx"))) return false;
      const text = fs.readFileSync(file, "utf8");
      // Icons sirf ek jagah se aayein — warna styling/aria behaviour bikhar jata hai.
      return /<svg[\s>]/.test(text) && !/logo|chart|sparkline/i.test(text);
    });
    expect(strays.map((file) => path.relative(ROOT, file))).toEqual([]);
  });
});

describe("nav icons match their own label", () => {
  /** Phase 18: nav ab lib/nav/admin-nav.ts (data) se aata hai. */
  function navPairs(): Array<{ label: string; icon: string }> {
    return ADMIN_NAV.flatMap((group) =>
      group.items.filter((item) => item.icon).map((item) => ({ label: item.label, icon: item.icon! })),
    );
  }

  it("every nav item has an icon", () => {
    const items = ADMIN_NAV.flatMap((group) => group.items);
    expect(items.filter((item) => !item.icon)).toEqual([]);
  });

  it("every nav icon exists in the registry", () => {
    for (const { label, icon } of navPairs()) {
      expect(iconExists(icon), `${label} -> ${icon}`).toBe(true);
    }
  });

  it("each area gets the icon that means it", () => {
    const expected: Record<string, string> = {
      Dashboard: "home",
      Reports: "bar-chart",
      "Din band karein": "moon",
      Menu: "utensils",
      Stock: "box",
      Recipes: "book",
      Customers: "users",
      Loyalty: "gift",
      Campaigns: "megaphone",
      "Munafa / nuqsan": "trending-up",
      Kharcha: "receipt",
      Refunds: "rotate-ccw",
      Discounts: "tag",
      Branches: "building",
      Staff: "id-badge",
      Notifications: "bell",
      "QR menu": "qr",
      "Daily summary": "clipboard",
      Import: "upload",
      Export: "download",
      Settings: "sliders",
      Theme: "palette",
    };

    const pairs = navPairs();
    for (const [label, icon] of Object.entries(expected)) {
      const found = pairs.find((pair) => pair.label === label);
      expect(found, `nav item not found: ${label}`).toBeTruthy();
      expect(found?.icon, `${label} ke saath ghalat icon`).toBe(icon);
    }
  });

  it("no two areas share an icon by accident", () => {
    const icons = navPairs().map((pair) => pair.icon);
    const duplicates = icons.filter((icon, index) => icons.indexOf(icon) !== index);
    expect(duplicates).toEqual([]);
  });
});

describe("status icons match their own step", () => {
  const tracker = fs.readFileSync(path.join(ROOT, "components/public/order-tracker.tsx"), "utf8");

  function steps(): Array<{ key: string; label: string; icon: string }> {
    return [...tracker.matchAll(/\{ key: "([a-z_]+)", label: "([^"]+)", icon: "([a-z-]+)" \}/g)].map((m) => ({
      key: m[1],
      label: m[2],
      icon: m[3],
    }));
  }

  it("has all four order steps, each with its own icon", () => {
    const list = steps();
    expect(list.map((step) => step.key)).toEqual(["sent_to_kitchen", "preparing", "ready", "completed"]);
    expect(list.map((step) => step.icon)).toEqual(["receipt", "flame", "bell", "check-circle"]);
    expect(steps().every((step) => iconExists(step.icon))).toBe(true);
  });

  it("step labels go through tr() so they are never left in Roman Urdu", () => {
    expect(tracker).toContain("tr(step.label)");
    for (const step of steps()) {
      expect(step.label in ui, `missing dictionary key: ${step.label}`).toBe(true);
    }
  });
});

describe("dashboard cards", () => {
  const page = fs.readFileSync(path.join(ROOT, "app/(admin)/admin/page.tsx"), "utf8");

  it("every BigCard has a semantic icon from the registry", () => {
    const cards = [...page.matchAll(/<BigCard\s+icon="([a-z-]+)"\s+label=\{tr\("([^"]+)"\)\}/g)].map((m) => ({
      icon: m[1],
      label: m[2],
    }));
    expect(cards.length).toBe(5);
    for (const card of cards) expect(iconExists(card.icon), `${card.label}: ${card.icon}`).toBe(true);
  });

  it("summary cards carry the icons that match their numbers", () => {
    const expected: Record<string, string> = {
      "Aaj ki sale": "trending-up",
      "Aaj ka munafa": "wallet",
      Orders: "clipboard",
      "Average bill": "bar-chart",
      "Gallay mein cash": "banknote",
    };
    for (const [label, icon] of Object.entries(expected)) {
      expect(page).toContain(`icon="${icon}"\n          label={tr("${label}")}`);
    }
  });

  it("the old emoji shortcuts are now real icons", () => {
    expect(page).not.toContain("👋");
    expect(page).toContain('"alert-triangle"');
    expect(page).toContain('"info"');
    expect(page).toContain('name="plus-circle"');
    expect(page).toContain('name="ban"');
    expect(page).toContain('name="check-circle"');
  });

  it("delta arrows are icons, not ▲/▼ characters", () => {
    expect(page).not.toContain("▲");
    expect(page).not.toContain("▼");
    expect(page).toContain('delta.direction === 1 ? "arrow-up" : "arrow-down"');
  });
});

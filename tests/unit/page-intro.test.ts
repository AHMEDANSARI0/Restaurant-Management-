import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { iconExists } from "../../apps/web/components/icons";
import { ADMIN_NAV } from "../../apps/web/lib/nav/admin-nav";

const ROOT = path.resolve(__dirname, "../../apps/web");
const ADMIN = path.join(ROOT, "app/(admin)/admin");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

/**
 * Phase 17 — har page ke upar ek line: "ye page kya karta hai".
 *
 * Test ye pakka karta hai ke:
 *   1. koi admin page hint ke baghair na reh jaye,
 *   2. page ki hint wahi ho jo sidebar mein usi link ke neeche likhi hai,
 *   3. icon bhi wahi ho jo us area ka hai (menu aur page kabhi alag baat na karein),
 *   4. hint ek hi line ho (chhoti, aasan English/Urdu).
 */

/** Phase 18: nav data lib/nav/admin-nav.ts se (layout mein hardcode nahi). */
function navMap(): Record<string, { label: string; hint?: string; icon?: string }> {
  const map: Record<string, { label: string; hint?: string; icon?: string }> = {};
  for (const group of ADMIN_NAV) {
    for (const item of group.items) {
      map[item.href] = { label: item.label, hint: item.hint, icon: item.icon };
    }
  }
  return map;
}

const NAV = navMap();

function adminPages(): string[] {
  const out: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "page.tsx") out.push(full);
    }
  }
  walk(ADMIN);
  return out.sort();
}

function routeOf(file: string): string {
  const rel = path.relative(ADMIN, path.dirname(file));
  return rel === "." ? "/admin" : `/admin/${rel.split(path.sep).join("/")}`;
}

/** Print sheets par hint nahi hoti — wo screen nahi, kaghaz hain. */
const PRINT_SHEETS = ["/admin/qr/print"];

describe("every admin page says what it is for", () => {
  const pages = adminPages().filter((file) => !PRINT_SHEETS.includes(routeOf(file)));

  it("has at least one page per nav area", () => {
    expect(pages.length).toBeGreaterThanOrEqual(20);
  });

  it("each page renders PageIntro", () => {
    const missing = pages
      .filter((file) => !fs.readFileSync(file, "utf8").includes("<PageIntro"))
      .map(routeOf);
    expect(missing).toEqual([]);
  });

  it("each hint exists in the dictionary (en + ur)", () => {
    const missing: string[] = [];
    for (const file of pages) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/hint=\{tr\("([^"]+)"\)\}/g)) {
        const entry = ui[match[1]];
        if (!entry) missing.push(`${routeOf(file)}: ${match[1]}`);
        else if (!entry.en?.trim() || !entry.ur?.trim()) missing.push(`${routeOf(file)}: incomplete ${match[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("hints are one short line, not a paragraph", () => {
    const bad: string[] = [];
    for (const file of pages) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/hint=\{tr\("([^"]+)"\)\}/g)) {
        const en = ui[match[1]]?.en ?? "";
        if (en.length > 60 || en.includes("\n")) bad.push(`${match[1]} -> ${en}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("page hint matches its sidebar link", () => {
  const pages = adminPages().filter((file) => NAV[routeOf(file)]);

  function pageIntro(file: string) {
    const source = fs.readFileSync(file, "utf8");
    const match = source.match(/<PageIntro icon="([a-z-]+)" title=\{tr\("([^"]+)"\)\} hint=\{tr\("([^"]+)"\)\}/);
    return match ? { icon: match[1], title: match[2], hint: match[3] } : null;
  }

  it("every nav link with a page carries a hint", () => {
    const withoutHint = Object.entries(NAV)
      .filter(([, item]) => !item.hint)
      .map(([href]) => href);
    expect(withoutHint).toEqual([]);
  });

  it("page hint === sidebar hint, page icon === sidebar icon", () => {
    const mismatches: string[] = [];
    for (const file of pages) {
      const route = routeOf(file);
      const nav = NAV[route];
      const intro = pageIntro(file);
      if (!intro) {
        mismatches.push(`${route}: PageIntro missing`);
        continue;
      }
      // customers/[id] apna naam dikhata hai — sirf hint/icon compare karein
      if (route.endsWith("/customers/[id]") || route.includes("[")) {
        if (intro.hint !== nav.hint) mismatches.push(`${route}: hint ${intro.hint} != ${nav.hint}`);
        continue;
      }
      if (intro.title !== nav.label) mismatches.push(`${route}: title ${intro.title} != ${nav.label}`);
      if (intro.hint !== nav.hint) mismatches.push(`${route}: hint ${intro.hint} != ${nav.hint}`);
      if (intro.icon !== nav.icon) mismatches.push(`${route}: icon ${intro.icon} != ${nav.icon}`);
    }
    // inventory/reports nav mein nahi hai — uske liye PageIntro ka hona hi kaafi hai
    expect(mismatches.filter((row) => !row.startsWith("/admin/inventory/reports"))).toEqual([]);
  });

  it("every page icon exists in the icon registry", () => {
    const missing: string[] = [];
    for (const file of adminPages()) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/<PageIntro icon="([a-z-]+)"/g)) {
        if (!iconExists(match[1])) missing.push(`${routeOf(file)}: ${match[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("POS screen", () => {
  const posPage = fs.readFileSync(path.join(ROOT, "app/(pos)/pos/page.tsx"), "utf8");
  const terminal = fs.readFileSync(path.join(ROOT, "components/pos/pos-terminal.tsx"), "utf8");

  it("has a one-line hint under the title", () => {
    expect(posPage).toContain('{tr("Item tap karein, phir Send to kitchen")}');
    expect(ui["Item tap karein, phir Send to kitchen"]).toBeTruthy();
  });

  it("shows only Subtotal / Discount / Total; tax, service and rounding are tucked away", () => {
    const dl = terminal.slice(terminal.indexOf("<dl "), terminal.indexOf("</dl>"));
    expect(dl).toContain("{tr(\"Subtotal\")}");
    expect(dl).toContain("{tr(\"Total\")}");
    expect(dl).toContain("<details");
    const detailsBlock = dl.slice(dl.indexOf("<details"));
    expect(detailsBlock).toContain("Tax (");
    expect(detailsBlock).toContain("Service");
    expect(detailsBlock).toContain("Rounding");
  });

  it("dropped the +1/+2/+3 quick buttons next to − / +", () => {
    expect(terminal).not.toContain("QUANTITY_STEPS.slice(0, 3)");
    expect(terminal).not.toContain("const QUANTITY_STEPS");
  });

  it("labels go through tr() so the cashier can work in English or Urdu", () => {
    for (const key of ["Order (bill)", "No items yet — tap an item", "Subtotal", "Total", "Send to kitchen"]) {
      expect(terminal).toContain(`tr("${key}")`);
      expect(ui[key]?.en, `missing dictionary key: ${key}`).toBeTruthy();
    }
  });

  it("the primary button says the same thing regardless of language", () => {
    expect(terminal).toContain('tr("Send to kitchen")');
    expect(terminal).toContain('tr("Queue offline order")');
  });
});

describe("one line per page", () => {
  it("no page repeats a second descriptive paragraph under the intro", () => {
    const offenders: string[] = [];
    for (const file of adminPages()) {
      const source = fs.readFileSync(file, "utf8");
      const after = source.slice(source.indexOf("<PageIntro"));
      const next = after.slice(after.indexOf("/>") + 2, after.indexOf("/>") + 320);
      // sirf branch/date/tareekh wali metadata line allowed hai
      if (/<p className="text-sm text-muted-foreground">\s*\{tr\("(?!aaj ka hisaab|paisa tax)/.test(next)) {
        offenders.push(routeOf(file));
      }
    }
    expect(offenders).toEqual([]);
  });
});

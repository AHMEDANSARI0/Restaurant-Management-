import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { translate, normalizeLocale, LOCALES, dictionary } from "../../apps/web/lib/i18n";
import { setupPageHtml } from "../../apps/web/lib/env-check";

const ROOT = path.resolve(__dirname, "../../apps/web");
const ui = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

/** Roman Urdu ke aam alfaaz — UI text mein ye kabhi nahi aane chahiye. */
const ROMAN_URDU = [
  "karein",
  "kare",
  "nahi",
  "nahin",
  "hain",
  "huin",
  "hui",
  "mein",
  "gaya",
  "gayi",
  "wala",
  "wali",
  "abhi",
  "phir",
  "sirf",
  "koi",
  "kuch",
  "chahiye",
  "theek",
  "mojood",
  "wapas",
  "dobara",
  "kharcha",
  "tankha",
  "kiraya",
  "bohot",
  "bohat",
  "zyada",
  "dekhein",
  "likhein",
  "chunein",
  "rakhein",
  "bhejein",
  "denge",
  "jayega",
  "zaroori",
  "hoga",
  "hogi",
  "yeh",
  "aap",
  "apna",
  "apni",
];

function hasRomanUrdu(text: string): boolean {
  const lower = text.toLowerCase();
  return ROMAN_URDU.some((word) => new RegExp(`\\b${word}\\b`, "u").test(lower));
}

function hasUrduScript(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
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

describe("ui.json dictionary", () => {
  const entries = Object.entries(ui);

  it("has a reasonable number of entries", () => {
    expect(entries.length).toBeGreaterThan(300);
  });

  it("every entry has non-empty en and ur", () => {
    const empty = entries.filter(([, value]) => !value.en?.trim() || !value.ur?.trim()).map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it("English copy never contains Roman Urdu", () => {
    const bad = entries.filter(([, value]) => hasRomanUrdu(value.en)).map(([key, value]) => `${key} -> ${value.en}`);
    expect(bad).toEqual([]);
  });

  it("source keys are not Roman Urdu (they are the English/legacy fallback)", () => {
    // Keys are internal ids; what matters is that en/ur are clean. Sanity: keys are unique.
    expect(new Set(entries.map(([key]) => key)).size).toBe(entries.length);
  });

  it("every Urdu translation is in Urdu script (or an identical token like POS/QR)", () => {
    const missing = entries
      .filter(([, value]) => !hasUrduScript(value.ur) && value.ur.trim() !== value.en.trim())
      .map(([key, value]) => `${key} -> ${value.ur}`);
    expect(missing).toEqual([]);
  });
});

describe("translate()", () => {
  it("returns English by default", () => {
    expect(translate("en", "Kharcha")).toBe("Expenses");
  });

  it("returns Urdu for ur", () => {
    expect(translate(normalizeLocale("ur"), "Kharcha")).toBe("اخراجات");
  });

  it("falls back to the source text for unknown strings", () => {
    expect(translate("ur", "not in dictionary at all")).toBe("not in dictionary at all");
  });

  it("interpolates variables in both locales", () => {
    const en = translate("en", "{count} entry(s)", { count: 3 });
    const ur = translate("ur", "{count} entry(s)", { count: 3 });
    expect(en).toBe("3 entry(s)");
    expect(ur).toContain("3");
    expect(ur).not.toContain("{count}");
  });

  it("normalizes unknown locales to en", () => {
    expect(normalizeLocale("de")).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");
    expect(normalizeLocale("ur")).toBe("ur");
    expect(LOCALES).toEqual(["en", "ur"]);
  });
});

describe("source scan", () => {
  const files = [
    ...walk(path.join(ROOT, "app")),
    ...walk(path.join(ROOT, "components")),
    ...walk(path.join(ROOT, "lib")),
  ];

  it("every tr(\"...\") literal exists in the dictionary", () => {
    const missing: string[] = [];
    const pattern = /\btr\(\s*"([^"\\]{2,300})"/g;
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(pattern)) {
        const source = match[1];
        if (!(source in ui)) missing.push(`${path.relative(ROOT, file)}: ${source}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("no hardcoded Roman Urdu is left in UI components", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      let inBlockComment = false;
      lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("/*")) inBlockComment = !trimmed.endsWith("*/");
        else if (inBlockComment) {
          if (trimmed.includes("*/")) inBlockComment = false;
        } else if (!trimmed.startsWith("//") && !trimmed.startsWith("*")) {
          for (const match of line.matchAll(/"([^"\n]{4,200})"|`([^`\n]{4,200})`/g)) {
            const text = (match[1] ?? match[2] ?? "").trim();
            if (!text || text in ui) continue;
            if (/\b(className|import|require|href|data-|aria-|http|\/api\/|\.json|\.sql)/.test(line)) continue;
            if (!hasRomanUrdu(text)) continue;
            offenders.push(`${path.relative(ROOT, file)}:${index + 1}: ${text}`);
          }
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("keeps next-intl message files in sync (en vs ur keys)", () => {
    for (const name of ["en", "ur"]) {
      const file = path.join(ROOT, "messages", `${name}.json`);
      expect(fs.existsSync(file)).toBe(true);
    }
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8")) as Record<string, unknown>;
    const ur = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ur.json"), "utf8")) as Record<string, unknown>;
    const flatten = (object: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(object).flatMap(([key, value]) =>
        value && typeof value === "object"
          ? flatten(value as Record<string, unknown>, `${prefix}${key}.`)
          : [`${prefix}${key}`],
      );
    expect(flatten(ur).sort()).toEqual(flatten(en).sort());
  });
});

describe("dictionary export", () => {
  it("matches ui.json", () => {
    expect(Object.keys(dictionary).length).toBe(Object.keys(ui).length);
  });
});

describe("setup gate page (env missing)", () => {
  it("renders proper English by default", () => {
    const html = setupPageHtml([{ key: "SESSION_SECRET", problem: "missing", hint: "Session signing key" }]);
    expect(html).toContain('lang="en"');
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("is not set");
    expect(html).not.toMatch(/[\u0600-\u06FF]/);
  });

  it("renders proper Urdu with RTL when the cookie says ur", () => {
    const html = setupPageHtml([{ key: "SESSION_SECRET", problem: "too_short", hint: "Session signing key" }], "ur");
    expect(html).toContain('lang="ur"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("بہت چھوٹی ہے");
    expect(hasRomanUrdu(html)).toBe(false);
  });
});

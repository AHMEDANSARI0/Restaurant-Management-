import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  THEME_PRESETS,
  THEME_PRESET_BUNDLES,
  auditTheme,
  contrastRatio,
  isThemePreset,
  parseHex,
  presetTokens,
  relativeLuminance,
  themePassesAA,
  wcagLevel,
} from "../../packages/theme-tokens/src/index";
import {
  CANONICAL_SECTIONS,
  SECTION_KINDS,
  canonicalKind,
  defaultSectionsForNewPage,
  isCanonicalSection,
  newSectionKinds,
  sectionDef,
} from "../../apps/web/lib/website/sections";
import {
  CONSENT_COOKIE,
  acceptAll,
  consentAllows,
  necessaryOnly,
  parseConsent,
  serializeConsent,
  validPixelId,
} from "../../apps/web/lib/consent/consent";
import { IMAGE_PRESETS, blurStyle, pickSource, requireAlt } from "../../apps/web/lib/website/images";
import { a11yScore, auditMarkup } from "../../apps/web/lib/website/a11y";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0035_website_foundation.sql"), "utf8");

describe("theme presets — 3 demo themes", () => {
  it("teen presets hain, har aik light + dark", () => {
    expect(THEME_PRESETS).toEqual(["fast_food", "desi_bbq", "cafe"]);

    for (const name of THEME_PRESETS) {
      const bundle = THEME_PRESET_BUNDLES[name];
      expect(bundle.light.colors.primary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(bundle.dark.colors.primary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(bundle.light.radius).not.toBe(bundle.dark.radius === undefined ? "" : "-");
      expect(bundle.decorativeSlot).toBe(false);
    }
  });

  it("har preset WCAG AA pass karta hai (light + dark)", () => {
    for (const name of THEME_PRESETS) {
      const bundle = THEME_PRESET_BUNDLES[name];
      expect(themePassesAA(bundle.light), `${name} light`).toBe(true);
      expect(themePassesAA(bundle.dark), `${name} dark`).toBe(true);
    }
  });

  it("preset switch sirf tokens badalta hai", () => {
    expect(presetTokens("fast_food").colors.primary).toBe("#c2410c");
    expect(presetTokens("fast_food", "dark").colors.background).toBe("#0c0a09");
    expect(presetTokens("desi_bbq", "light").colors.primary).toBe("#166534");
    expect(presetTokens("nope")).toBe(THEME_PRESET_BUNDLES.cafe.light);
    expect(isThemePreset("cafe")).toBe(true);
    expect(isThemePreset("neon")).toBe(false);
  });

  it("radius aur fonts preset se aate hain", () => {
    expect(THEME_PRESET_BUNDLES.fast_food.light.radius).toBe("1rem");
    expect(THEME_PRESET_BUNDLES.cafe.light.radius).toBe("0.25rem");
    expect(THEME_PRESET_BUNDLES.desi_bbq.light.fontHeading).toContain("Nastaliq");
  });
});

describe("contrast checker", () => {
  it("hex parse aur luminance", () => {
    expect(parseHex("#fff")).toEqual([255, 255, 255]);
    expect(parseHex("#000000")).toEqual([0, 0, 0]);
    expect(parseHex("rgb(0,0,0)")).toBeNull();
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 3);
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 3);
  });

  it("ratio aur level", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    expect(wcagLevel(21)).toBe("AAA");
    expect(wcagLevel(4.5)).toBe("AA");
    expect(wcagLevel(3.2)).toBe("AA-large");
    expect(wcagLevel(2)).toBe("fail");
  });

  it("kharab theme pakri jati hai", () => {
    const bad = {
      ...THEME_PRESET_BUNDLES.cafe.light,
      colors: { ...THEME_PRESET_BUNDLES.cafe.light.colors, foreground: "#777777", background: "#888888" },
    };
    const findings = auditTheme(bad);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((finding) => !finding.passes)).toBe(true);
    expect(themePassesAA(bad)).toBe(false);
  });
});

describe("section registry v2 — pack ki 11 sections", () => {
  it("11 canonical sections", () => {
    expect(CANONICAL_SECTIONS).toHaveLength(11);
    expect(CANONICAL_SECTIONS).toContain("opening-hours");
    expect(CANONICAL_SECTIONS).toContain("how-it-works");
    expect(CANONICAL_SECTIONS).toContain("featured-dishes");
    expect(CANONICAL_SECTIONS).toContain("menu-grid");
    expect(CANONICAL_SECTIONS).toContain("deals-and-combos");
    expect(CANONICAL_SECTIONS).toContain("testimonials");
    expect(CANONICAL_SECTIONS).toContain("location-map");
    expect(CANONICAL_SECTIONS).toContain("contact");
    expect(CANONICAL_SECTIONS).toContain("footer");
    expect(isCanonicalSection("footer")).toBe(true);
    expect(isCanonicalSection("rocket")).toBe(false);
  });

  it("purane kinds canonical par map hote hain", () => {
    expect(canonicalKind("hours")).toBe("opening-hours");
    expect(canonicalKind("menu_highlight")).toBe("menu-grid");
    expect(canonicalKind("location")).toBe("location-map");
    expect(canonicalKind("menu-grid")).toBe("menu-grid");
    expect(canonicalKind("rocket")).toBe("menu-grid");
  });

  it("har kind ka def, fields aur icon maujood hai", () => {
    for (const kind of SECTION_KINDS) {
      const def = sectionDef(kind);
      expect(def.kind).toBe(kind);
      expect(def.fields.length).toBeGreaterThan(0);
      expect(def.label.length).toBeGreaterThan(0);
    }
  });

  it("naye kinds ki list aur default page", () => {
    expect(newSectionKinds()).toContain("how-it-works");
    expect(newSectionKinds()).not.toContain("hero");

    const defaults = defaultSectionsForNewPage();
    expect(defaults[0]).toBe("hero");
    expect(defaults).toContain("opening-hours");
    expect(defaults).toContain("footer");
  });
});

describe("cookie consent", () => {
  it("roundtrip", () => {
    expect(CONSENT_COOKIE).toBe("rs_consent");
    const all = acceptAll();
    expect(parseConsent(serializeConsent(all))).toEqual(all);

    const minimal = necessaryOnly();
    expect(parseConsent(serializeConsent(minimal))?.analytics).toBe(false);
  });

  it("ghalat cookie reject", () => {
    expect(parseConsent(null)).toBeNull();
    expect(parseConsent("v1.a1")).toBeNull();
    expect(parseConsent("v9.a1.m1.2026-12-01")).toBeNull();
    expect(parseConsent("v1.x1.m1.2026-12-01")).toBeNull();
  });

  it("category gating", () => {
    expect(consentAllows(null, "necessary")).toBe(true);
    expect(consentAllows(null, "analytics")).toBe(false);
    expect(consentAllows(acceptAll(), "analytics")).toBe(true);
    expect(consentAllows(necessaryOnly(), "marketing")).toBe(false);
  });

  it("pixel id validation", () => {
    expect(validPixelId("G-ABC123")).toBe("G-ABC123");
    expect(validPixelId("ab")).toBeNull();
    expect(validPixelId("bad id!")).toBeNull();
    expect(validPixelId(null)).toBeNull();
  });
});

describe("images + a11y", () => {
  it("blur placeholder gradient", () => {
    const style = blurStyle("menu/chai.jpg");
    expect(style.backgroundImage.startsWith("linear-gradient(")).toBe(true);
    expect(blurStyle("menu/chai.jpg")).toEqual(style);
    expect(blurStyle("menu/naan.jpg")).not.toEqual(style);
  });

  it("responsive source pick", () => {
    const sizes = { "400": "a-400.webp", "800": "a-800.webp", "1600": "a-1600.webp" };
    expect(pickSource(sizes, 300)).toBe("a-400.webp");
    expect(pickSource(sizes, 900)).toBe("a-1600.webp");
    expect(pickSource({}, 400)).toBeNull();
    expect(IMAGE_PRESETS.hero.sizes).toBe("100vw");
    expect(requireAlt(null)).toBe("");
  });

  it("a11y audit asli masle pakadta hai", () => {
    const bad = `<html><body><h2>Chai</h2><img src="x.jpg"><a href="/x"></a><div id="a"></div><div id="a"></div></body></html>`;
    const issues = auditMarkup(bad);
    const rules = issues.map((issue) => issue.rule);

    expect(rules).toContain("h1-missing");
    expect(rules).toContain("img-alt");
    expect(rules).toContain("link-text");
    expect(rules).toContain("duplicate-id");
    expect(rules).toContain("html-lang");
    expect(a11yScore(issues)).toBeLessThan(100);
  });

  it("saaf markup par koi issue nahi", () => {
    const good = `<html lang="en"><body><h1>Garrison Biryani</h1><img src="x.jpg" alt="Biryani plate"><a href="/menu">Menu</a><button type="button">Order Now</button></body></html>`;
    expect(auditMarkup(good)).toEqual([]);
    expect(a11yScore([])).toBe(100);
  });
});

describe("migration 0035 wiring", () => {
  it("publish / rollback / versions", () => {
    expect(SQL).toContain("create table if not exists public.website_page_versions");
    expect(SQL).toContain("function public.website_publish");
    expect(SQL).toContain("function public.website_rollback");
    expect(SQL).toContain("function public.website_publish_due");
    expect(SQL).toContain("function public.theme_preset_apply");
    expect(SQL).toContain("on delete to public.website_page_versions do instead nothing");
  });

  it("naye kinds DB mein qabool", () => {
    expect(SQL).toContain("'how-it-works'");
    expect(SQL).toContain("'opening-hours'");
    expect(SQL).toContain("'deals-and-combos'");
    expect(SQL).toContain("'footer'");
    expect(SQL).toContain("website_sections_kind_check");
  });

  it("scheduled publish + theme columns", () => {
    expect(SQL).toContain("add column if not exists publish_at timestamptz");
    expect(SQL).toContain("add column if not exists theme_preset text");
    expect(SQL).toContain("add column if not exists analytics_id text");
  });
});

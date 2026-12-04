import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_GALLERY_IMAGES,
  SECTION_KINDS,
  SECTION_ORDER,
  canMove,
  cleanSectionContent,
  emptyContent,
  isHttpsUrl,
  isSectionKind,
  metaDescription,
  metaTitle,
  movePlan,
  orderedSections,
  pagePath,
  parseLines,
  resolveSlug,
  restaurantJsonLd,
  sectionDef,
  sectionHeading,
  sectionIssues,
  sectionSummary,
  seoIssues,
  sitemapEntries,
  slugProblem,
  slugify,
} from "../../apps/web/lib/website/sections";
import {
  baseUrlFromHeaders,
  buildSiteJsonLd,
  buildSiteMetadata,
  jsonLdScript,
  siteDescription,
  siteUrl,
} from "../../apps/web/lib/website/seo";
import type { PublicSite } from "../../apps/web/lib/website/data";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function site(overrides: Partial<PublicSite> = {}): PublicSite {
  return {
    tenant: { name: "Biryani House", slug: "demo" },
    page: {
      slug: "home",
      title: "Home",
      isHome: true,
      seoTitle: null,
      seoDescription: null,
      ogImageUrl: null,
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    pages: [
      { slug: "home", title: "Home", isHome: true },
      { slug: "about", title: "About us", isHome: false },
    ],
    sections: [
      {
        id: "s1",
        kind: "hero",
        position: 0,
        content: { heading: "Biryani House", body: "Slow cooked, every day", imageUrl: "https://cdn.test/hero.jpg" },
      },
      {
        id: "s2",
        kind: "location",
        position: 1,
        content: { heading: "Find us", body: "12 Tariq Road, Karachi", phone: "03001234567" },
      },
    ],
    ...overrides,
  };
}

describe("section registry", () => {
  it("has the nine section kinds", () => {
    expect(SECTION_KINDS.length).toBe(18);
    expect(SECTION_ORDER).toEqual([...SECTION_KINDS]);
  });

  it("every kind has a label, hint and at least one field", () => {
    for (const kind of SECTION_KINDS) {
      const def = sectionDef(kind);
      expect(def.label.length).toBeGreaterThan(1);
      expect(def.hint.length).toBeGreaterThan(3);
      expect(def.fields.length).toBeGreaterThan(0);
      expect(def.kind).toBe(kind);
    }
  });

  it("field keys are unique inside a kind", () => {
    for (const kind of SECTION_KINDS) {
      const keys = sectionDef(kind).fields.map((field) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("recognises only known kinds", () => {
    expect(isSectionKind("hero")).toBe(true);
    expect(isSectionKind("gallery")).toBe(true);
    expect(isSectionKind("carousel")).toBe(false);
    expect(isSectionKind("")).toBe(false);
  });

  it("empty content has every field key and nothing else", () => {
    const content = emptyContent("hero");
    expect(Object.keys(content).sort()).toEqual(sectionDef("hero").fields.map((field) => field.key).sort());
    expect(Object.values(content).every((value) => value === "")).toBe(true);
  });
});

describe("content cleaning", () => {
  it("keeps only registry keys and trims", () => {
    const content = cleanSectionContent("hero", {
      heading: "  Biryani House  ",
      body: "Slow cooked",
      rogue: "drop me",
      imageUrl: "https://cdn.test/hero.jpg",
    });

    expect(content.heading).toBe("Biryani House");
    expect(content.body).toBe("Slow cooked");
    expect("rogue" in content).toBe(false);
    expect(content.ctaLabel).toBe("");
  });

  it("truncates to the field limit instead of failing", () => {
    const long = "a".repeat(200);
    const content = cleanSectionContent("hero", { heading: long });
    expect(content.heading.length).toBe(80);
  });

  it("turns non-string values into empty text", () => {
    const content = cleanSectionContent("about", { heading: 42, body: null });
    expect(content.heading).toBe("");
    expect(content.body).toBe("");
  });

  it("only accepts https links", () => {
    expect(isHttpsUrl("https://cdn.test/a.jpg")).toBe(true);
    expect(isHttpsUrl("http://cdn.test/a.jpg")).toBe(false);
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpsUrl("")).toBe(false);
  });
});

describe("section issues", () => {
  it("flags a missing required field", () => {
    const issues = sectionIssues("hero", { heading: "" });
    expect(issues.some((issue) => issue.key === "hero.heading" && issue.problem === "missing")).toBe(true);
  });

  it("passes a complete hero", () => {
    const issues = sectionIssues("hero", {
      heading: "Biryani House",
      imageUrl: "https://cdn.test/hero.jpg",
    });
    expect(issues).toEqual([]);
  });

  it("flags a link that is not https", () => {
    const issues = sectionIssues("location", {
      body: "12 Tariq Road",
      mapUrl: "http://maps.test/x",
    });
    expect(issues).toEqual([{ key: "location.mapUrl", problem: "not_https" }]);
  });

  it("flags text longer than the limit", () => {
    const issues = sectionIssues("text", { body: "b".repeat(900) });
    expect(issues).toEqual([{ key: "text.body", problem: "too_long" }]);
  });
});

describe("image list", () => {
  it("splits on new lines and commas, trimming blanks", () => {
    const lines = parseLines("https://a.test/1.jpg\n\nhttps://a.test/2.jpg, https://a.test/3.jpg", 8);
    expect(lines).toEqual(["https://a.test/1.jpg", "https://a.test/2.jpg", "https://a.test/3.jpg"]);
  });

  it("removes duplicates and keeps the limit", () => {
    const raw = Array.from({ length: 12 }, (_, index) => `https://a.test/${index % 10}.jpg`).join("\n");
    const lines = parseLines(raw, MAX_GALLERY_IMAGES);
    expect(lines.length).toBe(MAX_GALLERY_IMAGES);
    expect(new Set(lines).size).toBe(lines.length);
  });
});

describe("section summary", () => {
  it("uses the body, cut to a short line", () => {
    expect(sectionSummary("about", { body: "  We cook  " })).toBe("We cook");
    expect(sectionSummary("about", { body: "x".repeat(120) }).length).toBeLessThanOrEqual(71);
  });

  it("counts gallery images when there is no body", () => {
    expect(sectionSummary("gallery", { images: "https://a.test/1.jpg\nhttps://a.test/2.jpg" })).toBe(
      "2 image(s)",
    );
  });

  it("falls back to the registry label for a heading", () => {
    expect(sectionHeading("faq", { heading: "" })).toBe(sectionDef("faq").label);
    expect(sectionHeading("faq", { heading: "Timing" })).toBe("Timing");
  });
});

describe("order and position", () => {
  const rows = [
    { id: "c", position: 2 },
    { id: "a", position: 0 },
    { id: "b", position: 1 },
  ];

  it("sorts by position", () => {
    expect(orderedSections(rows).map((row) => row.id)).toEqual(["a", "b", "c"]);
  });

  it("cannot move the first section up or the last one down", () => {
    expect(canMove(rows, "a", "up")).toBe(false);
    expect(canMove(rows, "a", "down")).toBe(true);
    expect(canMove(rows, "c", "down")).toBe(false);
    expect(canMove(rows, "c", "up")).toBe(true);
    expect(canMove(rows, "zz", "up")).toBe(false);
  });

  it("produces a gap-free plan after moving up", () => {
    expect(movePlan(rows, "b", "up")).toEqual([
      { id: "b", position: 0 },
      { id: "a", position: 1 },
      { id: "c", position: 2 },
    ]);
  });

  it("produces a gap-free plan after moving down", () => {
    expect(movePlan(rows, "a", "down")).toEqual([
      { id: "b", position: 0 },
      { id: "a", position: 1 },
      { id: "c", position: 2 },
    ]);
  });

  it("renumbers without moving at the edges", () => {
    expect(movePlan(rows, "a", "up")).toEqual([
      { id: "a", position: 0 },
      { id: "b", position: 1 },
      { id: "c", position: 2 },
    ]);
  });

  it("closes gaps even when positions are far apart", () => {
    const sparse = [
      { id: "a", position: 0 },
      { id: "b", position: 40 },
      { id: "c", position: 90 },
    ];
    expect(movePlan(sparse, "c", "down").map((row) => row.position)).toEqual([0, 1, 2]);
  });
});

describe("slugs", () => {
  it("makes a safe slug", () => {
    expect(slugify("About Us")).toBe("about-us");
    expect(slugify("  Menu & Deals!  ")).toBe("menu-deals");
    expect(slugify("Already-slugged")).toBe("already-slugged");
    expect(slugify("!!!")).toBe("");
  });

  it("never leaves an empty slug", () => {
    expect(resolveSlug("")).toBe("home");
    expect(resolveSlug("!!!")).toBe("home");
    expect(resolveSlug("Our Story")).toBe("our-story");
  });

  it("rejects bad slugs", () => {
    expect(slugProblem("")).toBe("empty");
    expect(slugProblem("About Us")).toBe("invalid");
    expect(slugProblem("-about")).toBe("invalid");
    expect(slugProblem("about_us")).toBe("invalid");
    expect(slugProblem("about-us")).toBeNull();
    expect(slugProblem("a")).toBeNull();
  });
});

describe("SEO", () => {
  it("builds a title from the page when there is no SEO title", () => {
    expect(metaTitle({ title: "About us", slug: "about", seoTitle: null, seoDescription: null, ogImageUrl: null }, "Biryani House")).toBe(
      "About us · Biryani House",
    );
    expect(
      metaTitle(
        { title: "About us", slug: "about", seoTitle: "Our story", seoDescription: null, ogImageUrl: null },
        "Biryani House",
      ),
    ).toBe("Our story");
  });

  it("falls back to a short page description", () => {
    const page = { title: "About", slug: "about", seoTitle: null, seoDescription: null, ogImageUrl: null };
    expect(metaDescription(page, "We cook biryani")).toBe("We cook biryani");
    expect(metaDescription(page, "d".repeat(400)).length).toBe(180);
  });

  it("reports what is missing before publishing", () => {
    const page = { title: "About", slug: "about", seoTitle: null, seoDescription: null, ogImageUrl: null };
    expect(seoIssues(page, 0)).toEqual(["no_sections", "no_description"]);
    expect(seoIssues({ ...page, seoDescription: "Short" }, 3)).toEqual([]);
    expect(seoIssues({ ...page, seoDescription: "d".repeat(200) }, 1)).toEqual(["long_description"]);
  });

  it("puts the home page at the site root", () => {
    expect(pagePath("demo", { slug: "home", is_home: true })).toBe("/site/demo");
    expect(pagePath("demo", { slug: "about", is_home: false })).toBe("/site/demo/about");
  });

  it("builds absolute sitemap urls with home first", () => {
    const entries = sitemapEntries("https://demo.test/", "demo", [
      { slug: "home", is_home: true, updated_at: "2026-12-01T00:00:00.000Z" },
      { slug: "about", is_home: false, updated_at: null },
    ]);

    expect(entries[0]).toEqual({
      url: "https://demo.test/site/demo",
      lastModified: "2026-12-01T00:00:00.000Z",
      priority: 1,
    });
    expect(entries[1].url).toBe("https://demo.test/site/demo/about");
    expect(entries[1].priority).toBe(0.6);
  });
});

describe("public site metadata", () => {
  it("builds canonical, open graph and twitter tags", () => {
    const metadata = buildSiteMetadata(site(), "https://demo.test");
    expect(metadata.title).toBe("Home · Biryani House");
    expect(metadata.description).toBe("Slow cooked, every day");
    expect(metadata.alternates?.canonical).toBe("https://demo.test/site/demo");
    expect(metadata.openGraph?.url).toBe("https://demo.test/site/demo");
    expect(metadata.twitter?.card).toBe("summary_large_image");
  });

  it("uses the page SEO description when the owner wrote one", () => {
    const data = site();
    data.page.seoDescription = "Biryani on Tariq Road since 1998";

    expect(siteDescription(data)).toBe("Biryani on Tariq Road since 1998");
  });

  it("builds a Restaurant schema from hero and location", () => {
    const jsonLd = buildSiteJsonLd(site(), "https://demo.test");
    expect(jsonLd["@type"]).toBe("Restaurant");
    expect(jsonLd.name).toBe("Biryani House");
    expect(jsonLd.telephone).toBe("03001234567");
    expect(jsonLd.image).toBe("https://cdn.test/hero.jpg");
    expect(jsonLd.url).toBe(siteUrl("https://demo.test", "demo", site()));
  });

  it("omits empty fields instead of sending nulls", () => {
    const jsonLd = restaurantJsonLd({ name: "Biryani House", url: "https://demo.test/site/demo" });
    expect(Object.keys(jsonLd).sort()).toEqual(["@context", "@type", "name", "url"]);
  });

  it("escapes the script payload", () => {
    const script = jsonLdScript(restaurantJsonLd({ name: "</script><b>", url: "https://demo.test" }));
    expect(script).not.toContain("</script>");
    expect(script).toContain("\\u003c");
  });

  it("derives the base url from the request headers", () => {
    expect(baseUrlFromHeaders("demo.test", "https")).toBe("https://demo.test");
    expect(baseUrlFromHeaders("demo.test", "http")).toBe("http://demo.test");
    expect(baseUrlFromHeaders(null, null)).toBe("http://localhost:3000");
  });
});

describe("Phase 41 wiring", () => {
  it("ships the website migration with its own header", () => {
    const sql = read("supabase/migrations/0026_website.sql");
    expect(sql.split("\n")[0]).toBe("-- 0026_website.sql");
    expect(sql).toContain("create table if not exists public.website_pages");
    expect(sql).toContain("create table if not exists public.website_sections");
    expect(sql).toContain("website_page_get");
    expect(sql).toContain("website_sitemap");
  });

  it("keeps the public read RPC closed to drafts at the SQL level", () => {
    const sql = read("supabase/migrations/0026_website.sql");
    expect(sql).toContain("status = 'published'");
    expect(sql).toContain("and is_visible");
  });

  it("adds the migration to the combined order", () => {
    expect(read("scripts/combine-migrations.mjs")).toContain('"0026_website.sql"');
  });

  it("adds the admin area to the sidebar", () => {
    const nav = read("apps/web/lib/nav/admin-nav.ts");
    expect(nav).toContain('href: "/admin/website"');
    expect(nav).toContain('icon: "globe"');
  });

  it("lets the public site through the login wall", () => {
    expect(read("apps/web/middleware.ts")).toContain('"/site"');
  });

  it("indexes the public site and keeps staff areas out", () => {
    expect(read("apps/web/app/sitemap.xml/route.ts")).toContain("sitemapEntries");
    const robots = read("apps/web/app/robots.txt/route.ts");
    expect(robots).toContain('"/admin"');
    expect(robots).toContain("Disallow: ${path}");
    expect(robots).toContain("/sitemap.xml");
  });
});

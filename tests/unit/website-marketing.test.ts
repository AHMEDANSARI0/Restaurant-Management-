import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ALLERGEN_FILTERS,
  DIET_FILTERS,
  EMPTY_FILTER,
  REVIEW_THRESHOLD,
  canSubmitContact,
  canSubmitReview,
  filterQuery,
  parseMenuFilter,
  ratingSummary,
  slugIsSafe,
  toggleFilterHref,
  type SiteLiveData,
} from "../../apps/web/lib/website/marketing";
import {
  basePathFor,
  breadcrumbJsonLd,
  buildSiteJsonLd,
  hreflangAlternates,
  menuJsonLd,
  ratingJsonLd,
} from "../../apps/web/lib/website/seo";
import type { PublicSite } from "../../apps/web/lib/website/data";
import { sectionDef } from "../../apps/web/lib/website/sections";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0036_website_marketing.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const SITE_VIEW = fs.readFileSync(
  path.join(ROOT, "apps/web/components/public/website/site-view.tsx"),
  "utf8",
);

function site(overrides: Partial<PublicSite["page"]> = {}): PublicSite {
  return {
    tenant: { name: "Biryani House", slug: "demo" },
    page: {
      slug: "home",
      title: "Home",
      isHome: true,
      seoTitle: null,
      seoDescription: "Slow cooked biryani",
      ogImageUrl: null,
      themePreset: "desi_bbq",
      themeMode: "light",
      analyticsId: null,
      pixelId: null,
      updatedAt: "2026-12-01T00:00:00Z",
      ...overrides,
    },
    pages: [{ slug: "home", title: "Home", isHome: true }],
    sections: [],
  };
}

function live(overrides: Partial<SiteLiveData> = {}): SiteLiveData {
  return {
    basePath: "/site/demo",
    menu: {
      items: [
        {
          id: "11111111-1111-1111-1111-111111111111",
          name: "Chicken Biryani",
          nameUr: null,
          category: "Rice",
          categoryUr: null,
          priceMinor: 45000,
          available: true,
          photo: null,
          tags: ["popular"],
          allergens: ["nuts"],
        },
      ],
      count: 1,
      filter: EMPTY_FILTER,
    },
    reviews: { reviews: [], count: 0, average: null },
    delivery: {
      inZone: null,
      zoneName: null,
      branchName: null,
      feeMinor: null,
      minOrderMinor: null,
      freeDeliveryMinor: null,
      etaMinutes: null,
      areas: [],
    },
    orderToken: null,
    orderItems: [],
    ...overrides,
  };
}

describe("menu filters", () => {
  it("only known diet values pass through", () => {
    expect(parseMenuFilter({ diet: "veg" })).toEqual({ diet: "veg", free: null });
    expect(parseMenuFilter({ diet: "keto" }).diet).toBeNull();
    expect(parseMenuFilter({ diet: "VEG" }).diet).toBe("veg");
  });

  it("array values use the first entry", () => {
    expect(parseMenuFilter({ free: ["nuts", "dairy"] }).free).toBe("nuts");
  });

  it("known allergens pass, junk is dropped", () => {
    expect(parseMenuFilter({ free: "nuts" }).free).toBe("nuts");
    expect(parseMenuFilter({ free: "glitter" }).free).toBeNull();
  });

  it("empty / missing search keeps both filters off", () => {
    expect(parseMenuFilter(null)).toEqual(EMPTY_FILTER);
    expect(parseMenuFilter({})).toEqual(EMPTY_FILTER);
  });

  it("query string is stable and ordered", () => {
    expect(filterQuery({ diet: "veg", free: "nuts" })).toBe("diet=veg&free=nuts");
    expect(filterQuery(EMPTY_FILTER)).toBe("");
  });

  it("a chip toggles on then off, keeping the other filter", () => {
    const base = "/site/demo";
    const veg = toggleFilterHref(base, EMPTY_FILTER, { diet: "veg" });
    expect(veg).toBe("/site/demo?diet=veg");

    const both = toggleFilterHref(base, { diet: "veg", free: null }, { free: "nuts" });
    expect(both).toBe("/site/demo?diet=veg&free=nuts");

    expect(toggleFilterHref(base, { diet: "veg", free: "nuts" }, { diet: "veg" })).toBe(
      "/site/demo?free=nuts",
    );
  });

  it("filter lists match the database check constraints", () => {
    expect([...DIET_FILTERS]).toEqual(["veg", "vegan", "gluten_free", "jain"]);
    expect(ALLERGEN_FILTERS).toContain("mustard");
    expect(ALLERGEN_FILTERS).toHaveLength(10);
  });
});

describe("rating threshold", () => {
  it("threshold is the pack's five", () => {
    expect(REVIEW_THRESHOLD).toBe(5);
  });

  it("under five approved reviews the average is hidden", () => {
    expect(ratingSummary(4, 4.9).average).toBeNull();
    expect(ratingSummary(4, 4.9).count).toBe(4);
  });

  it("at five reviews the average shows", () => {
    expect(ratingSummary(5, 4.2)).toEqual({ average: 4.2, count: 5 });
  });
});

describe("input guards", () => {
  it("review needs a 1-5 rating, a uuid token and a uuid dish", () => {
    const token = "11111111-1111-1111-1111-111111111111";
    const item = "22222222-2222-2222-2222-222222222222";

    expect(canSubmitReview({ rating: 5, orderToken: token, itemId: item })).toBeNull();
    expect(canSubmitReview({ rating: 0, orderToken: token, itemId: item })).toBe("rating");
    expect(canSubmitReview({ rating: 6, orderToken: token, itemId: item })).toBe("rating");
    expect(canSubmitReview({ rating: 4, orderToken: "abc", itemId: item })).toBe("token");
    expect(canSubmitReview({ rating: 4, orderToken: token, itemId: "x" })).toBe("item");
    expect(canSubmitReview({ rating: 4, orderToken: token, itemId: item, body: "a".repeat(601) })).toBe(
      "too_long",
    );
  });

  it("contact needs a name, a reachable phone and a real message", () => {
    expect(canSubmitContact({ name: "Sara", phone: "03001234567", message: "Shaadi ka order" })).toBeNull();
    expect(canSubmitContact({ name: "S", phone: "03001234567", message: "Shaadi ka order" })).toBe("name");
    expect(canSubmitContact({ name: "Sara", phone: "12", message: "Shaadi ka order" })).toBe("phone");
    expect(canSubmitContact({ name: "Sara", phone: "03001234567", message: "hi" })).toBe("too_short");
    expect(
      canSubmitContact({ name: "Sara", phone: "03001234567", message: "a".repeat(1001) }),
    ).toBe("too_long");
  });

  it("tenant slug must be a safe path segment", () => {
    expect(slugIsSafe("demo")).toBe(true);
    expect(slugIsSafe("demo-2")).toBe(true);
    expect(slugIsSafe("../etc")).toBe(false);
    expect(slugIsSafe("Demo Shop")).toBe(false);
  });
});

describe("SEO", () => {
  it("hreflang keeps one clean URL per language", () => {
    const map = hreflangAlternates("https://example.com/site/demo?diet=veg");
    expect(map["en-PK"]).toBe("https://example.com/site/demo");
    expect(map["ur-PK"]).toBe("https://example.com/site/demo?lang=ur");
    expect(map["x-default"]).toBe("https://example.com/site/demo");
  });

  it("base path follows home vs sub page", () => {
    expect(basePathFor("demo", { slug: "home", isHome: true })).toBe("/site/demo");
    expect(basePathFor("demo", { slug: "menu", isHome: false })).toBe("/site/demo/menu");
  });

  it("menu schema groups items and formats prices", () => {
    const jsonLd = menuJsonLd(
      [
        { name: "Chicken Biryani", priceMinor: 45000, category: "Rice" },
        { name: "Chai", priceMinor: 15000, category: "Drinks" },
      ],
      "https://example.com/site/demo",
    );

    expect(jsonLd?.["@type"]).toBe("Menu");
    const sections = jsonLd?.hasMenuSection as { name: string; hasMenuItem: { offers: { price: string } }[] }[];
    expect(sections).toHaveLength(2);
    expect(sections[0].hasMenuItem[0].offers.price).toBe("450.00");
  });

  it("empty menu produces no schema", () => {
    expect(menuJsonLd([], "https://example.com")).toBeNull();
  });

  it("aggregate rating stays out until five approved reviews", () => {
    expect(ratingJsonLd({ count: 4, average: 4.9 })).toBeNull();
    expect(ratingJsonLd({ count: 5, average: null })).toBeNull();
    expect(ratingJsonLd({ count: 6, average: 4.25 })).toEqual({
      "@type": "AggregateRating",
      ratingValue: 4.3,
      reviewCount: 6,
      bestRating: 5,
      worstRating: 1,
    });
  });

  it("breadcrumbs need at least two stops", () => {
    expect(breadcrumbJsonLd([{ name: "Home", url: "https://example.com" }])).toBeNull();
    const crumbs = breadcrumbJsonLd([
      { name: "Home", url: "https://example.com" },
      { name: "Menu", url: "https://example.com/menu" },
    ]);
    expect((crumbs?.itemListElement as unknown[]).length).toBe(2);
  });

  it("home page JSON-LD is a single restaurant node", () => {
    const jsonLd = buildSiteJsonLd(site(), "https://example.com");
    expect(jsonLd["@type"]).toBe("Restaurant");
    expect(jsonLd["@graph"]).toBeUndefined();
  });

  it("sub page adds breadcrumbs and menu, still no rating under five", () => {
    const jsonLd = buildSiteJsonLd(
      site({ slug: "menu", title: "Menu", isHome: false }),
      "https://example.com",
      live(),
    );
    const graph = jsonLd["@graph"] as Record<string, unknown>[];
    expect(Array.isArray(graph)).toBe(true);

    const types = graph.map((node) => node["@type"]);
    expect(types).toContain("Restaurant");
    expect(types).toContain("Menu");
    expect(types).toContain("BreadcrumbList");
    expect(types).not.toContain("AggregateRating");
  });

  it("rating appears in the graph once the threshold is met", () => {
    const jsonLd = buildSiteJsonLd(site(), "https://example.com", live({
      reviews: { reviews: [], count: 7, average: 4.6 },
    }));
    const graph = jsonLd["@graph"] as Record<string, unknown>[];
    const types = graph.map((node) => node["@type"]);
    expect(types).toContain("AggregateRating");
  });
});

describe("section registry (marketing wiring)", () => {
  it("menu-grid can pin a dish list", () => {
    expect(sectionDef("menu-grid").fields.map((field) => field.key)).toContain("items");
  });

  it("featured-dishes can pin dish names too", () => {
    expect(sectionDef("featured-dishes").fields.map((field) => field.key)).toContain("items");
  });

  it("location-map has the delivery check toggle", () => {
    expect(sectionDef("location-map").fields.map((field) => field.key)).toContain("deliveryCheck");
  });

  it("contact has the form toggle", () => {
    expect(sectionDef("contact").fields.map((field) => field.key)).toContain("form");
  });

  it("testimonials has the guest review toggle", () => {
    expect(sectionDef("testimonials").fields.map((field) => field.key)).toContain("reviewForm");
  });

  it("the site view renders live menu, reviews, delivery and forms", () => {
    expect(SITE_VIEW).toContain("DeliveryCheckBox");
    expect(SITE_VIEW).toContain("ContactForm");
    expect(SITE_VIEW).toContain("ReviewForm");
    expect(SITE_VIEW).toContain("formatMoney(item.priceMinor");
  });
});

describe("migration 0036 wiring", () => {
  it("is part of the combined migration", () => {
    expect(COMBINE).toContain("0036_website_marketing.sql");
  });

  it("exposes the five public RPCs", () => {
    for (const fn of [
      "site_delivery_check",
      "site_menu",
      "site_reviews",
      "site_review_submit",
      "site_contact_submit",
    ]) {
      expect(SQL).toContain(`function public.${fn}`);
    }
  });

  it("anon can call them, and only these", () => {
    expect(SQL).toContain("to anon, authenticated, service_role");
    expect(SQL).not.toMatch(/grant execute on function public\.site_menu[^;]*to public;/);
  });

  it("reviews only leave the server when approved", () => {
    expect(SQL).toContain("and r.status = 'approved'");
    expect(SQL).toContain("when v_approved >= 5 then");
  });

  it("a review needs the order token and a dish from that order", () => {
    expect(SQL).toContain("order token is required");
    expect(SQL).toContain("was not in the order");
    expect(SQL).toContain("order not finished");
  });

  it("contact messages are deduped instead of piling up", () => {
    expect(SQL).toContain("interval '6 hours'");
    expect(SQL).toContain("'duplicate', true");
  });

  it("suspended tenants cannot serve a public site", () => {
    expect(SQL).toContain("v_tenant.status in ('suspended', 'cancelled')");
  });
});

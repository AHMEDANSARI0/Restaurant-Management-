import type { Metadata } from "next";
import type { PublicSite } from "@/lib/website/data";
import type { SiteLiveData } from "@/lib/website/marketing";
import { REVIEW_THRESHOLD } from "@/lib/website/marketing";
import { metaDescription, metaTitle, pagePath, restaurantJsonLd } from "@/lib/website/sections";

function firstText(site: PublicSite, kind: "hero" | "about" | "menu_highlight" | "text"): string {
  const section = site.sections.find((row) => row.kind === kind);
  return section?.content.body?.trim() ?? "";
}

function firstImage(site: PublicSite): string | undefined {
  const hero = site.sections.find((row) => row.kind === "hero");
  if (hero?.content.imageUrl) return hero.content.imageUrl;

  const about = site.sections.find((row) => row.kind === "about");
  if (about?.content.imageUrl) return about.content.imageUrl;

  return site.page.ogImageUrl ?? undefined;
}

function locationOf(site: PublicSite): { address?: string; phone?: string } {
  const section = site.sections.find((row) => row.kind === "location");
  if (!section) return {};

  return {
    address: section.content.body?.trim() || undefined,
    phone: section.content.phone?.trim() || undefined,
  };
}

export function siteDescription(site: PublicSite): string {
  return metaDescription(site.page, firstText(site, "hero") || firstText(site, "about") || site.page.title);
}

export function siteUrl(baseUrl: string, tenantSlug: string, site: PublicSite): string {
  return `${baseUrl.replace(/\/+$/, "")}${pagePath(tenantSlug, { slug: site.page.slug, is_home: site.page.isHome })}`;
}

/** Site ka apna path — filter/token query in ke baghair. */
export function basePathFor(tenantSlug: string, page: { slug: string; isHome: boolean }): string {
  return pagePath(tenantSlug, { slug: page.slug, is_home: page.isHome });
}

/**
 * hreflang: dono zubanein aik hi page par hain (cookie se switch hoti hai),
 * is liye `?lang=` wala URL declare karte hain — Google ko clear rehta hai.
 */
export function hreflangAlternates(url: string): Record<string, string> {
  const clean = url.split("?")[0];
  return {
    "en-PK": clean,
    "ur-PK": `${clean}?lang=ur`,
    "x-default": clean,
  };
}

export function buildSiteMetadata(site: PublicSite, baseUrl: string): Metadata {
  const url = siteUrl(baseUrl, site.tenant.slug, site);
  const title = metaTitle(site.page, site.tenant.name);
  const description = siteDescription(site);
  const image = firstImage(site);

  return {
    title,
    description,
    alternates: { canonical: url, languages: hreflangAlternates(url) },
    openGraph: {
      title,
      description,
      url,
      siteName: site.tenant.name,
      type: "website",
      ...(image ? { images: [{ url: image }] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(image ? { images: [image] } : {}),
    },
  };
}

export type JsonLdMenuLine = { name: string; priceMinor: number; category: string; currency?: string };

/** Menu schema — sirf woh items jo page par waqai dikh rahe hain. */
export function menuJsonLd(items: JsonLdMenuLine[], url: string): Record<string, unknown> | null {
  if (items.length === 0) return null;

  const sections = new Map<string, JsonLdMenuLine[]>();
  for (const item of items.slice(0, 60)) {
    const list = sections.get(item.category) ?? [];
    list.push(item);
    sections.set(item.category, list);
  }

  return {
    "@type": "Menu",
    "@id": `${url}#menu`,
    name: "Menu",
    hasMenuSection: [...sections.entries()].map(([name, rows]) => ({
      "@type": "MenuSection",
      name,
      hasMenuItem: rows.map((row) => ({
        "@type": "MenuItem",
        name: row.name,
        offers: {
          "@type": "Offer",
          price: (row.priceMinor / 100).toFixed(2),
          priceCurrency: row.currency ?? "PKR",
        },
      })),
    })),
  };
}

/**
 * AggregateRating sirf tab jab `REVIEW_THRESHOLD` (5) se zyada approved reviews hon.
 * Kam reviews par schema mein rating dalna Google ke qawaid ke khilaf hai — is liye chhod dete hain.
 */
export function ratingJsonLd(input: {
  count: number;
  average: number | null;
}): Record<string, unknown> | null {
  if (input.count < REVIEW_THRESHOLD) return null;
  if (input.average === null || Number.isNaN(input.average)) return null;

  return {
    "@type": "AggregateRating",
    ratingValue: Number(input.average.toFixed(1)),
    reviewCount: input.count,
    bestRating: 5,
    worstRating: 1,
  };
}

export function breadcrumbJsonLd(
  entries: { name: string; url: string }[],
): Record<string, unknown> | null {
  if (entries.length < 2) return null;

  return {
    "@type": "BreadcrumbList",
    itemListElement: entries.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      item: entry.url,
    })),
  };
}

export function buildSiteJsonLd(
  site: PublicSite,
  baseUrl: string,
  live?: Pick<SiteLiveData, "menu" | "reviews">,
): Record<string, unknown> {
  const location = locationOf(site);
  const image = firstImage(site);
  const url = siteUrl(baseUrl, site.tenant.slug, site);

  const graph: Record<string, unknown>[] = [
    restaurantJsonLd({
      name: site.tenant.name,
      url,
      description: siteDescription(site),
      image,
      phone: location.phone,
      address: location.address,
    }),
  ];

  const menu = live ? menuJsonLd(
    live.menu.items.map((item) => ({
      name: item.name,
      priceMinor: item.priceMinor,
      category: item.category,
    })),
    url,
  ) : null;
  if (menu) graph.push(menu);

  const rating = live ? ratingJsonLd({ count: live.reviews.count, average: live.reviews.average }) : null;
  if (rating) graph.push({ ...rating, "@id": `${url}#rating` });

  const crumbs = breadcrumbJsonLd(
    site.page.isHome
      ? []
      : [
          { name: site.tenant.name, url: `${baseUrl.replace(/\/+$/, "")}/site/${site.tenant.slug}` },
          { name: site.page.title, url },
        ],
  );
  if (crumbs) graph.push(crumbs);

  if (graph.length === 1) return graph[0];

  return { "@context": "https://schema.org", "@graph": graph };
}

export function jsonLdScript(jsonLd: Record<string, unknown>): string {
  return JSON.stringify(jsonLd).replace(/</g, "\\u003c");
}

export function baseUrlFromHeaders(host: string | null, proto: string | null): string {
  const safeHost = (host ?? "").trim();
  if (!safeHost) return "http://localhost:3000";
  const scheme = proto === "http" ? "http" : "https";
  return `${scheme}://${safeHost}`;
}

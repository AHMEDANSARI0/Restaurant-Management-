import type { IconName } from "@/components/icons";

export const SECTION_KINDS = [
  "hero",
  "about",
  "menu_highlight",
  "gallery",
  "hours",
  "location",
  "cta",
  "faq",
  "text",
  "opening-hours",
  "how-it-works",
  "featured-dishes",
  "menu-grid",
  "deals-and-combos",
  "testimonials",
  "location-map",
  "contact",
  "footer",
] as const;

export type SectionKind = (typeof SECTION_KINDS)[number];

export type FieldType = "text" | "textarea" | "url" | "lines";

export type SectionField = {
  key: string;
  label: string;
  type: FieldType;
  maxLength: number;
  required?: boolean;
};

export type SectionDef = {
  kind: SectionKind;
  label: string;
  hint: string;
  icon: IconName;
  fields: SectionField[];
};

export type SectionContent = Record<string, string>;

export type PageSeo = {
  title: string;
  slug: string;
  seoTitle: string | null;
  seoDescription: string | null;
  ogImageUrl: string | null;
};

export const SECTION_REGISTRY: Record<SectionKind, SectionDef> = {
  hero: {
    kind: "hero",
    label: "Hero",
    hint: "The first screen: name, one line, one button",
    icon: "flame",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Subheading", type: "textarea", maxLength: 200 },
      { key: "imageUrl", label: "Image link", type: "url", maxLength: 300 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  about: {
    kind: "about",
    label: "About",
    hint: "Who you are, in a short paragraph",
    icon: "info",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Body", type: "textarea", maxLength: 600, required: true },
      { key: "imageUrl", label: "Image link", type: "url", maxLength: 300 },
    ],
  },
  menu_highlight: {
    kind: "menu_highlight",
    label: "Menu highlight",
    hint: "Point guests at the dishes worth ordering",
    icon: "utensils",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Body", type: "textarea", maxLength: 300 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  gallery: {
    kind: "gallery",
    label: "Gallery",
    hint: "Up to 8 image links, one per line",
    icon: "palette",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "images", label: "Image links", type: "lines", maxLength: 2400 },
    ],
  },
  hours: {
    kind: "hours",
    label: "Opening hours",
    hint: "When you are open, one line per day",
    icon: "calendar",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Hours", type: "textarea", maxLength: 300, required: true },
    ],
  },
  location: {
    kind: "location",
    label: "Location",
    hint: "Address, map link and phone number",
    icon: "building",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Address", type: "textarea", maxLength: 200, required: true },
      { key: "mapUrl", label: "Map link", type: "url", maxLength: 300 },
      { key: "phone", label: "Phone", type: "text", maxLength: 20 },
    ],
  },
  cta: {
    kind: "cta",
    label: "Call to action",
    hint: "One clear next step: book, order, call",
    icon: "megaphone",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Body", type: "textarea", maxLength: 200 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24, required: true },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200, required: true },
    ],
  },
  faq: {
    kind: "faq",
    label: "Questions",
    hint: "Question and answer, one pair per two lines",
    icon: "clipboard",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Question and answer", type: "textarea", maxLength: 600, required: true },
    ],
  },
  "opening-hours": {
    kind: "opening-hours",
    label: "Opening hours",
    hint: "Opening times, one line per day",
    icon: "calendar",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Hours", type: "lines", maxLength: 400, required: true },
      { key: "note", label: "Note", type: "text", maxLength: 120 },
    ],
  },
  "how-it-works": {
    kind: "how-it-works",
    label: "How it works",
    hint: "Three or four steps from menu to pickup",
    icon: "check-circle",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Steps (one per line)", type: "lines", maxLength: 400, required: true },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  "featured-dishes": {
    kind: "featured-dishes",
    label: "Featured dishes",
    hint: "Chef's pick dishes straight from the menu",
    icon: "flame",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Intro line", type: "textarea", maxLength: 200 },
      { key: "count", label: "How many dishes", type: "text", maxLength: 2 },
      { key: "items", label: "Dish names (one per line, khaali = chef picks)", type: "lines", maxLength: 300 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  "menu-grid": {
    kind: "menu-grid",
    label: "Menu grid",
    hint: "Full menu or one category, with prices",
    icon: "utensils",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "category", label: "Category (khaali = sab)", type: "text", maxLength: 60 },
      { key: "items", label: "Only these dishes (one per line, khaali = poora menu)", type: "lines", maxLength: 300 },
      { key: "body", label: "Intro line", type: "textarea", maxLength: 200 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  "deals-and-combos": {
    kind: "deals-and-combos",
    label: "Deals and combos",
    hint: "One deal per line: name, price, detail",
    icon: "tag",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Deals (one per line)", type: "lines", maxLength: 600 },
      { key: "ctaLabel", label: "Button label", type: "text", maxLength: 24 },
      { key: "ctaHref", label: "Button link", type: "text", maxLength: 200 },
    ],
  },
  testimonials: {
    kind: "testimonials",
    label: "Testimonials",
    hint: "Approved reviews only (hidden below five)",
    icon: "users",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Intro line", type: "textarea", maxLength: 200 },
      { key: "reviewForm", label: "Guest review form (on = dikhao)", type: "text", maxLength: 3 },
    ],
  },
  "location-map": {
    kind: "location-map",
    label: "Location + map",
    hint: "Address, map link and phone in one block",
    icon: "building",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Address", type: "textarea", maxLength: 200, required: true },
      { key: "mapUrl", label: "Map link", type: "url", maxLength: 300 },
      { key: "phone", label: "Phone", type: "text", maxLength: 20 },
      { key: "deliveryCheck", label: "Delivery area check (on/off)", type: "text", maxLength: 3 },
    ],
  },
  contact: {
    kind: "contact",
    label: "Contact",
    hint: "Name, phone and message go to the owner inbox",
    icon: "bell",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80, required: true },
      { key: "body", label: "Intro line", type: "textarea", maxLength: 200 },
      { key: "phone", label: "Phone", type: "text", maxLength: 20 },
      { key: "email", label: "Email", type: "text", maxLength: 120 },
      { key: "form", label: "Contact form (on/off)", type: "text", maxLength: 3 },
    ],
  },
  footer: {
    kind: "footer",
    label: "Footer",
    hint: "Footer strip: address, phone and social links",
    icon: "globe",
    fields: [
      { key: "heading", label: "Brand line", type: "text", maxLength: 80 },
      { key: "body", label: "Address / note", type: "textarea", maxLength: 200 },
      { key: "phones", label: "Phones (one per line)", type: "lines", maxLength: 120 },
      { key: "socials", label: "Social links (one per line)", type: "lines", maxLength: 400 },
    ],
  },
  text: {
    kind: "text",
    label: "Text block",
    hint: "Plain paragraph for anything else",
    icon: "book",
    fields: [
      { key: "heading", label: "Heading", type: "text", maxLength: 80 },
      { key: "body", label: "Body", type: "textarea", maxLength: 800, required: true },
    ],
  },
};

export const SECTION_ORDER: SectionKind[] = [...SECTION_KINDS];

export const MAX_GALLERY_IMAGES = 8;

export function isSectionKind(value: string): value is SectionKind {
  return (SECTION_KINDS as readonly string[]).includes(value);
}

export function sectionDef(kind: SectionKind): SectionDef {
  return SECTION_REGISTRY[kind];
}

export function emptyContent(kind: SectionKind): SectionContent {
  const content: SectionContent = {};
  for (const field of SECTION_REGISTRY[kind].fields) content[field.key] = "";
  return content;
}

function tidy(value: unknown, maxLength: number): string {
  const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  return text.length > maxLength ? text.slice(0, maxLength).trimEnd() : text;
}

export function isHttpsUrl(value: string): boolean {
  return /^https:\/\/[^\s]+$/i.test(value.trim());
}

export function parseLines(raw: string, max: number): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const part of raw.split(/[\n,]+/)) {
    const value = part.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    lines.push(value);
    if (lines.length >= max) break;
  }

  return lines;
}

export function cleanSectionContent(
  kind: SectionKind,
  input: Record<string, unknown> | null | undefined,
): SectionContent {
  const content: SectionContent = {};

  for (const field of SECTION_REGISTRY[kind].fields) {
    content[field.key] = tidy(input?.[field.key], field.maxLength);
  }

  return content;
}

export type ContentIssue = { key: string; problem: "missing" | "too_long" | "not_https" };

export function sectionIssues(
  kind: SectionKind,
  input: Record<string, unknown> | null | undefined,
): ContentIssue[] {
  const issues: ContentIssue[] = [];

  for (const field of SECTION_REGISTRY[kind].fields) {
    const raw = typeof input?.[field.key] === "string" ? String(input?.[field.key]).trim() : "";
    const label = `${kind}.${field.key}`;

    if (field.required && !raw) {
      issues.push({ key: label, problem: "missing" });
      continue;
    }
    if (raw.length > field.maxLength) {
      issues.push({ key: label, problem: "too_long" });
      continue;
    }
    if (field.type === "url" && raw && !isHttpsUrl(raw)) {
      issues.push({ key: label, problem: "not_https" });
    }
  }

  return issues;
}

export function sectionHeading(kind: SectionKind, content: SectionContent): string {
  return content.heading?.trim() || SECTION_REGISTRY[kind].label;
}

export function sectionSummary(kind: SectionKind, content: SectionContent): string {
  const body = (content.body ?? "").replace(/\s+/g, " ").trim();

  if (body) return body.length > 70 ? `${body.slice(0, 70)}…` : body;
  if (kind === "gallery") {
    const count = parseLines(content.images ?? "", MAX_GALLERY_IMAGES).length;
    return count === 0 ? "" : `${count} image(s)`;
  }
  if (content.ctaLabel) return content.ctaLabel;
  if (content.phone) return content.phone;

  return "";
}

export type Positioned = { id: string; position: number };

export function orderedSections<T extends Positioned>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

export function canMove(rows: readonly Positioned[], id: string, direction: "up" | "down"): boolean {
  const list = orderedSections(rows);
  const index = list.findIndex((row) => row.id === id);
  if (index < 0) return false;
  return direction === "up" ? index > 0 : index < list.length - 1;
}

export function movePlan(
  rows: readonly Positioned[],
  id: string,
  direction: "up" | "down",
): { id: string; position: number }[] {
  const list = orderedSections(rows);
  const index = list.findIndex((row) => row.id === id);
  if (index < 0) return list.map((row, position) => ({ id: row.id, position }));

  const target = direction === "up" ? index - 1 : index + 1;
  if (target >= 0 && target < list.length) {
    const moved = list[index];
    list[index] = list[target];
    list[target] = moved;
  }

  return list.map((row, position) => ({ id: row.id, position }));
}

export function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

export function resolveSlug(raw: string): string {
  return slugify(raw) || "home";
}

export function slugProblem(raw: string): "empty" | "invalid" | null {
  const value = raw.trim();
  if (!value) return "empty";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(value)) return "invalid";
  return null;
}

export function metaTitle(page: PageSeo, tenantName: string): string {
  const title = page.seoTitle?.trim();
  if (title) return title;
  return page.title.trim() ? `${page.title.trim()} · ${tenantName}` : tenantName;
}

export function metaDescription(page: PageSeo, fallback: string): string {
  const description = page.seoDescription?.trim();
  if (description) return description;
  return fallback.trim().slice(0, 180);
}

export function seoIssues(
  page: PageSeo,
  visibleSections: number,
): ("no_sections" | "no_description" | "long_description")[] {
  const issues: ("no_sections" | "no_description" | "long_description")[] = [];
  const description = page.seoDescription?.trim() ?? "";

  if (visibleSections === 0) issues.push("no_sections");
  if (!description) issues.push("no_description");
  if (description.length > 180) issues.push("long_description");

  return issues;
}

export function pagePath(siteSlug: string, page: { slug: string; is_home: boolean }): string {
  return page.is_home ? `/site/${siteSlug}` : `/site/${siteSlug}/${page.slug}`;
}

export function sitemapEntries(
  baseUrl: string,
  siteSlug: string,
  pages: readonly { slug: string; is_home: boolean; updated_at?: string | null }[],
): { url: string; lastModified: string | null; priority: number }[] {
  const base = baseUrl.replace(/\/+$/, "");

  return pages.map((page) => ({
    url: `${base}${pagePath(siteSlug, page)}`,
    lastModified: page.updated_at ?? null,
    priority: page.is_home ? 1 : 0.6,
  }));
}

export type JsonLdInput = {
  name: string;
  url: string;
  description?: string;
  image?: string;
  phone?: string;
  address?: string;
};

export function restaurantJsonLd(input: JsonLdInput): Record<string, unknown> {
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: input.name,
    url: input.url,
  };

  if (input.description) jsonLd.description = input.description;
  if (input.image) jsonLd.image = input.image;
  if (input.phone) jsonLd.telephone = input.phone;
  if (input.address) {
    jsonLd.address = { "@type": "PostalAddress", streetAddress: input.address };
  }

  return jsonLd;
}

export const CANONICAL_SECTIONS = [
  "hero",
  "opening-hours",
  "how-it-works",
  "featured-dishes",
  "menu-grid",
  "deals-and-combos",
  "testimonials",
  "gallery",
  "location-map",
  "contact",
  "footer",
] as const;

export type CanonicalSection = (typeof CANONICAL_SECTIONS)[number];

export const LEGACY_ALIASES: Record<string, CanonicalSection> = {
  hours: "opening-hours",
  menu_highlight: "menu-grid",
  location: "location-map",
  about: "how-it-works",
  cta: "contact",
  faq: "testimonials",
  text: "menu-grid",
};

export function canonicalKind(kind: string): CanonicalSection {
  if ((CANONICAL_SECTIONS as readonly string[]).includes(kind)) return kind as CanonicalSection;
  return LEGACY_ALIASES[kind] ?? "menu-grid";
}

export function isCanonicalSection(kind: string): kind is CanonicalSection {
  return (CANONICAL_SECTIONS as readonly string[]).includes(kind);
}

export function newSectionKinds(): SectionKind[] {
  return SECTION_KINDS.filter((kind) => !(kind in LEGACY_ALIASES) && kind !== "hero" && kind !== "gallery");
}

export function defaultSectionsForNewPage(): SectionKind[] {
  return ["hero", "opening-hours", "how-it-works", "featured-dishes", "menu-grid", "location-map", "footer"];
}

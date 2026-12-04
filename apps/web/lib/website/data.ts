import { revalidateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  cleanSectionContent,
  isSectionKind,
  type SectionContent,
  type SectionKind,
} from "@/lib/website/sections";

export class WebsiteError extends Error {}

export type PageStatus = "draft" | "published";

export type WebsitePageRow = {
  id: string;
  slug: string;
  title: string;
  isHome: boolean;
  status: PageStatus;
  seoTitle: string | null;
  seoDescription: string | null;
  ogImageUrl: string | null;
  updatedAt: string;
};

export type WebsiteSectionRow = {
  id: string;
  kind: SectionKind;
  content: SectionContent;
  position: number;
  isVisible: boolean;
};

export type WebsitePageDetail = { page: WebsitePageRow; sections: WebsiteSectionRow[] };

export type PublicSitePage = {
  slug: string;
  title: string;
  isHome: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  ogImageUrl: string | null;
  themePreset: string | null;
  themeMode: "light" | "dark";
  analyticsId: string | null;
  pixelId: string | null;
  updatedAt: string;
};

export type PublicSiteSection = {
  id: string;
  kind: SectionKind;
  content: SectionContent;
  position: number;
};

export type PublicSite = {
  tenant: { name: string; slug: string };
  page: PublicSitePage;
  pages: { slug: string; title: string; isHome: boolean }[];
  sections: PublicSiteSection[];
};

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function codeFrom(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("slug already used")) return "slug_taken";
  if (text.includes("home page cannot be removed")) return "home_locked";
  if (text.includes("page not found")) return "page_not_found";
  if (text.includes("section not found")) return "section_not_found";
  if (text.includes("too many sections")) return "too_many_sections";
  return "save_failed";
}

function mapPage(row: Record<string, unknown>): WebsitePageRow {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    isHome: Boolean(row.is_home),
    status: row.status === "published" ? "published" : "draft",
    seoTitle: (row.seo_title as string | null) ?? null,
    seoDescription: (row.seo_description as string | null) ?? null,
    ogImageUrl: (row.og_image_url as string | null) ?? null,
    updatedAt: String(row.updated_at),
  };
}

function mapSection(row: Record<string, unknown>): WebsiteSectionRow {
  const kind = String(row.kind);

  return {
    id: String(row.id),
    kind: isSectionKind(kind) ? kind : "text",
    content: isSectionKind(kind)
      ? cleanSectionContent(kind, (row.content as Record<string, unknown>) ?? {})
      : cleanSectionContent("text", (row.content as Record<string, unknown>) ?? {}),
    position: Number(row.position),
    isVisible: Boolean(row.is_visible),
  };
}

export async function loadWebsitePages(tenantId: string): Promise<WebsitePageRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("website_pages")
    .select("id, slug, title, is_home, status, seo_title, seo_description, og_image_url, updated_at")
    .eq("tenant_id", tenantId)
    .is("deleted_at", null)
    .order("is_home", { ascending: false })
    .order("title");

  return (data ?? []).map(mapPage);
}

export async function loadWebsitePage(
  tenantId: string,
  pageRef: { id?: string; slug?: string },
): Promise<WebsitePageDetail | null> {
  const admin = createAdminClient();
  const query = admin
    .from("website_pages")
    .select("id, slug, title, is_home, status, seo_title, seo_description, og_image_url, updated_at")
    .eq("tenant_id", tenantId)
    .is("deleted_at", null)
    .limit(1);

  const { data: pages } = pageRef.id
    ? await query.eq("id", pageRef.id)
    : await query.eq("slug", pageRef.slug ?? "");

  const first = (pages ?? [])[0];
  if (!first) return null;

  const page = mapPage(first as Record<string, unknown>);

  const { data: sections } = await admin
    .from("website_sections")
    .select("id, kind, content, position, is_visible")
    .eq("tenant_id", tenantId)
    .eq("page_id", page.id)
    .is("deleted_at", null)
    .order("position")
    .order("created_at");

  return { page, sections: (sections ?? []).map(mapSection) };
}

export async function saveWebsitePage(input: {
  tenantId: string;
  id?: string | null;
  slug: string;
  title: string;
  status: PageStatus;
  seoTitle?: string | null;
  seoDescription?: string | null;
  ogImageUrl?: string | null;
  isHome?: boolean;
}): Promise<ActionResult<{ id: string; slug: string }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_page_save", {
    p: {
      tenant_id: input.tenantId,
      id: input.id ?? "",
      slug: input.slug,
      title: input.title,
      status: input.status,
      seo_title: input.seoTitle ?? "",
      seo_description: input.seoDescription ?? "",
      og_image_url: input.ogImageUrl ?? "",
      ...(input.isHome === undefined ? {} : { is_home: input.isHome }),
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };

  const row = data as { id: string; slug: string };
  return { ok: true, id: row.id, slug: row.slug };
}

export async function deleteWebsitePage(tenantId: string, id: string): Promise<ActionResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("website_page_delete", { p: { tenant_id: tenantId, id } });
  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

export async function addWebsiteSection(input: {
  tenantId: string;
  pageId: string;
  kind: SectionKind;
  content: SectionContent;
}): Promise<ActionResult<{ id: string }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_section_add", {
    p: {
      tenant_id: input.tenantId,
      page_id: input.pageId,
      kind: input.kind,
      content: input.content,
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };

  const row = data as { id: string };
  return { ok: true, id: row.id };
}

export async function updateWebsiteSection(input: {
  tenantId: string;
  id: string;
  content?: SectionContent;
  isVisible?: boolean;
}): Promise<ActionResult> {
  const admin = createAdminClient();
  const payload: Record<string, unknown> = { tenant_id: input.tenantId, id: input.id };
  if (input.content) payload.content = input.content;
  if (input.isVisible !== undefined) payload.is_visible = input.isVisible;

  const { error } = await admin.rpc("website_section_update", { p: payload });
  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

export async function moveWebsiteSection(
  tenantId: string,
  id: string,
  direction: "up" | "down",
): Promise<ActionResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("website_section_move", {
    p: { tenant_id: tenantId, id, direction },
  });
  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

export async function removeWebsiteSection(tenantId: string, id: string): Promise<ActionResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("website_section_remove", { p: { tenant_id: tenantId, id } });
  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

export async function loadPublicSite(
  tenantSlug: string,
  pageSlug?: string,
): Promise<PublicSite | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,48}$/i.test(tenantSlug)) return null;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_page_get", {
    p_tenant_slug: tenantSlug,
    p_slug: pageSlug ?? null,
  });

  if (error || !data) return null;

  const raw = data as {
    tenant: { name: string; slug: string };
    page: {
      slug: string;
      title: string;
      is_home: boolean;
      seo_title: string | null;
      seo_description: string | null;
      og_image_url: string | null;
      theme_preset: string | null;
      theme_mode: string | null;
      analytics_id: string | null;
      pixel_id: string | null;
      updated_at: string;
    };
    pages: { slug: string; title: string; is_home: boolean }[];
    sections: { id: string; kind: string; content: SectionContent; position: number }[];
  };

  return {
    tenant: raw.tenant,
    page: {
      slug: raw.page.slug,
      title: raw.page.title,
      isHome: Boolean(raw.page.is_home),
      seoTitle: raw.page.seo_title ?? null,
      seoDescription: raw.page.seo_description ?? null,
      ogImageUrl: raw.page.og_image_url ?? null,
      themePreset: raw.page.theme_preset ?? null,
      themeMode: raw.page.theme_mode === "dark" ? "dark" : "light",
      analyticsId: raw.page.analytics_id ?? null,
      pixelId: raw.page.pixel_id ?? null,
      updatedAt: raw.page.updated_at,
    },
    pages: (raw.pages ?? []).map((page) => ({
      slug: page.slug,
      title: page.title,
      isHome: Boolean(page.is_home),
    })),
    sections: (raw.sections ?? [])
      .filter((section) => isSectionKind(section.kind))
      .map((section) => ({
        id: section.id,
        kind: section.kind as SectionKind,
        content: cleanSectionContent(section.kind as SectionKind, section.content),
        position: section.position,
      })),
  };
}

export async function loadSiteSitemap(
  tenantSlug: string,
): Promise<{ slug: string; is_home: boolean; updated_at: string | null }[]> {
  if (!/^[a-z0-9][a-z0-9-]{0,48}$/i.test(tenantSlug)) return [];

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_sitemap", { p_tenant_slug: tenantSlug });
  if (error || !data) return [];

  const raw = data as { pages: { slug: string; is_home: boolean; updated_at: string | null }[] };
  return raw.pages ?? [];
}

/* ------------------------------------------------------------------ *
 * Phase 46.6 — publish / rollback / versions + branding (pack W4)
 * ------------------------------------------------------------------ */

export type PageVersion = {
  version: number;
  note: string | null;
  createdAt: string;
  sections: number;
};

export type Branding = {
  logoUrl: string | null;
  faviconUrl: string | null;
  appIconUrl: string | null;
  socialImageUrl: string | null;
  brandColor: string | null;
};

export const EMPTY_BRANDING: Branding = {
  logoUrl: null,
  faviconUrl: null,
  appIconUrl: null,
  socialImageUrl: null,
  brandColor: null,
};

export function siteTag(tenantSlug: string): string {
  return `site:${tenantSlug}`;
}

export async function publishWebsitePage(input: {
  tenantId: string;
  pageId: string;
  note?: string | null;
  publishAt?: string | null;
  tenantSlug?: string | null;
}): Promise<ActionResult<{ version: number; status: string }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_publish", {
    p: {
      tenant_id: input.tenantId,
      page_id: input.pageId,
      note: input.note ?? "",
      publish_at: input.publishAt ?? null,
    },
  });

  if (error || !data) return { ok: false, error: codeFrom(error?.message) };

  const row = data as { version?: number; status?: string };
  if (input.tenantSlug) revalidateTag(siteTag(input.tenantSlug));
  return { ok: true, version: Number(row.version ?? 0), status: String(row.status ?? "published") };
}

export async function rollbackWebsitePage(input: {
  tenantId: string;
  pageId: string;
  version: number;
  tenantSlug?: string | null;
}): Promise<ActionResult<{ version: number }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_rollback", {
    p: { tenant_id: input.tenantId, page_id: input.pageId, version: input.version },
  });

  if (error || !data) return { ok: false, error: codeFrom(error?.message) };

  const row = data as { version?: number };
  if (input.tenantSlug) revalidateTag(siteTag(input.tenantSlug));
  return { ok: true, version: Number(row.version ?? input.version) };
}

export async function loadWebsiteVersions(tenantId: string, pageId: string, limit = 20): Promise<PageVersion[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("website_version_list", {
    p: { tenant_id: tenantId, page_id: pageId, limit },
  });

  if (error || !data) return [];

  const rows = (Array.isArray(data) ? data : (data as { versions?: PageVersion[] }).versions ?? []) as {
    version: number;
    note: string | null;
    created_at?: string;
    published_at?: string;
    sections?: number;
  }[];

  return rows.map((row) => ({
    version: Number(row.version),
    note: row.note,
    createdAt: row.created_at ?? row.published_at ?? "",
    sections: Number(row.sections ?? 0),
  }));
}

export async function loadBranding(tenantId: string): Promise<Branding> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_branding_get", { p: { tenant_id: tenantId } });
  if (error || !data) return EMPTY_BRANDING;

  const raw = data as Record<string, unknown>;
  return {
    logoUrl: (raw.logo_url as string | null) ?? null,
    faviconUrl: (raw.favicon_url as string | null) ?? null,
    appIconUrl: (raw.app_icon_url as string | null) ?? null,
    socialImageUrl: (raw.social_image_url as string | null) ?? null,
    brandColor: (raw.brand_color as string | null) ?? null,
  };
}

export async function saveBranding(
  tenantId: string,
  input: Partial<Branding>,
): Promise<ActionResult<{ branding: Branding }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_branding_save", {
    p: {
      tenant_id: tenantId,
      logo_url: input.logoUrl ?? "",
      favicon_url: input.faviconUrl ?? "",
      app_icon_url: input.appIconUrl ?? "",
      social_image_url: input.socialImageUrl ?? "",
      brand_color: input.brandColor ?? "",
    },
  });

  if (error || !data) {
    const text = (error?.message ?? "").toLowerCase();
    const code = text.includes("https") ? "not_https" : text.includes("brand colour") ? "colour" : "save_failed";
    return { ok: false, error: code };
  }

  return { ok: true, branding: await loadBranding(tenantId) };
}

export async function loadReviews(
  tenantId: string,
  status: "pending" | "approved" | "hidden" | null = null,
): Promise<{
  id: string;
  itemName: string | null;
  rating: number;
  body: string | null;
  customerName: string | null;
  status: string;
  reply: string | null;
  source: string;
  createdAt: string;
}[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("item_review_list", {
    p: { tenant_id: tenantId, status: status ?? "", limit: 100 },
  });

  if (error || !data) return [];
  const rows = data as {
    id: string;
    item_name: string | null;
    rating: number;
    body: string | null;
    customer_name: string | null;
    status: string;
    reply: string | null;
    source: string;
    created_at: string;
  }[];

  return (rows ?? []).map((row) => ({
    id: row.id,
    itemName: row.item_name,
    rating: Number(row.rating),
    body: row.body,
    customerName: row.customer_name,
    status: row.status,
    reply: row.reply,
    source: row.source,
    createdAt: row.created_at,
  }));
}

export async function moderateReview(input: {
  tenantId: string;
  id: string;
  status: "approved" | "hidden" | "pending";
  reply?: string | null;
  moderatedBy?: string | null;
}): Promise<ActionResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("item_review_moderate", {
    p: {
      tenant_id: input.tenantId,
      id: input.id,
      status: input.status,
      reply: input.reply ?? "",
      moderated_by: input.moderatedBy ?? null,
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

export async function loadInbox(tenantId: string, status: string | null = null): Promise<{
  id: string;
  name: string;
  phone: string;
  message: string;
  status: string;
  createdAt: string;
}[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("contact_message_list", {
    p: { tenant_id: tenantId, status: status ?? "", limit: 100 },
  });

  if (error || !data) return [];

  return (data as {
    id: string;
    name: string;
    phone: string;
    message: string;
    status: string;
    created_at: string;
  }[]).map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
  }));
}

export async function handleInboxMessage(input: {
  tenantId: string;
  id: string;
  status: "new" | "handled" | "spam";
  handledBy?: string | null;
}): Promise<ActionResult> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("contact_message_handle", {
    p: {
      tenant_id: input.tenantId,
      id: input.id,
      status: input.status,
      handled_by: input.handledBy ?? null,
    },
  });

  if (error) return { ok: false, error: codeFrom(error.message) };
  return { ok: true };
}

/** Phase 46.7 — demo sites: teen seed sites + reset (sirf demo tenant par). */
export type DemoSite = { slug: string; name: string };

export async function loadDemoSites(tenantId: string): Promise<{ isDemo: boolean; sites: DemoSite[] }> {
  const admin = createAdminClient();
  const [{ data: tenant }, { data: demoTenants }] = await Promise.all([
    admin.from("tenants").select("is_demo").eq("id", tenantId).maybeSingle(),
    admin.from("tenants").select("slug, name").eq("is_demo", true).order("slug"),
  ]);

  return {
    isDemo: Boolean(tenant?.is_demo),
    sites: (demoTenants ?? []).map((row) => ({ slug: row.slug as string, name: row.name as string })),
  };
}

export async function resetDemoSite(tenantId: string): Promise<ActionResult<{ preset: string }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("demo_site_reset", { p: { tenant_id: tenantId } });

  if (error || !data) return { ok: false, error: codeFrom(error?.message) };

  const row = data as { preset?: string };
  return { ok: true, preset: String(row.preset ?? "desi") };
}

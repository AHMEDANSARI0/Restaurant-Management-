"use server";

import { redirect } from "next/navigation";
import { revalidatePath, revalidateTag } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { getTenantSlug } from "@/lib/tenant";
import {
  addWebsiteSection,
  deleteWebsitePage,
  moveWebsiteSection,
  publishWebsitePage,
  removeWebsiteSection,
  resetDemoSite,
  rollbackWebsitePage,
  saveBranding,
  saveWebsitePage,
  siteTag,
  updateWebsiteSection,
} from "@/lib/website/data";
import {
  cleanSectionContent,
  isHttpsUrl,
  isSectionKind,
  resolveSlug,
  sectionDef,
  sectionIssues,
  slugProblem,
  type SectionKind,
} from "@/lib/website/sections";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/website";

function back(page: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams({ page });
  for (const [key, value] of Object.entries(params)) query.set(key, value);
  return `${BASE}?${query.toString()}`;
}

function text(formData: FormData, key: string, max = 400): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

export async function savePageAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = text(formData, "id", 40) || null;
  const title = text(formData, "title", 80);
  const rawSlug = text(formData, "slug", 60);
  const status = formData.get("status") === "published" ? "published" : "draft";
  const seoTitle = text(formData, "seoTitle", 70);
  const seoDescription = text(formData, "seoDescription", 180);
  const ogImageUrl = text(formData, "ogImageUrl", 300);
  const makeHome = formData.get("makeHome") === "1";
  const slug = resolveSlug(rawSlug || title);

  if (slugProblem(slug)) redirect(back(slug, { error: "slug" }));
  if (seoTitle && seoTitle.length > 70) redirect(back(slug, { error: "seo_title" }));
  if (seoDescription.length > 180) redirect(back(slug, { error: "seo_description" }));
  if (ogImageUrl && !isHttpsUrl(ogImageUrl)) redirect(back(slug, { error: "og_image" }));

  const result = await saveWebsitePage({
    tenantId: scope.tenantId,
    id,
    slug,
    title: title || slug,
    status,
    seoTitle: seoTitle || null,
    seoDescription: seoDescription || null,
    ogImageUrl: ogImageUrl || null,
    isHome: makeHome ? true : undefined,
  });

  if (!result.ok) {
    logError("website.page_save_failed", { error: result.error });
    redirect(back(slug, { error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: id ? "website.page_updated" : "website.page_created",
    entityType: "website_page",
    entityId: result.id,
    after: { slug: result.slug, status },
  });

  const tenantSlug = await getTenantSlug();
  revalidatePath(BASE);
  if (tenantSlug) revalidatePath(`/site/${tenantSlug}/${result.slug}`);
  redirect(back(result.slug, { saved: "1" }));
}

/** Phase 46.6 — publish / schedule (future time) / rollback. */
export async function publishPageAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageId = text(formData, "pageId", 40);
  const pageSlug = text(formData, "page", 60);
  const note = text(formData, "note", 120);
  const publishAtRaw = text(formData, "publishAt", 30);

  if (!pageId) redirect(back(pageSlug, { error: "page_not_found" }));

  const publishAt = publishAtRaw ? new Date(publishAtRaw) : null;
  if (publishAt && Number.isNaN(publishAt.getTime())) redirect(back(pageSlug, { error: "publish_at" }));

  const tenantSlug = await getTenantSlug();
  const result = await publishWebsitePage({
    tenantId: scope.tenantId,
    pageId,
    note: note || null,
    publishAt: publishAt ? publishAt.toISOString() : null,
    tenantSlug,
  });

  if (!result.ok) {
    logError("website.publish_failed", { error: result.error });
    redirect(back(pageSlug, { error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: publishAt ? "website.page_scheduled" : "website.page_published",
    entityType: "website_page",
    entityId: pageId,
    after: { version: result.version, status: result.status },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug, { saved: "published" }));
}

export async function rollbackPageAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageId = text(formData, "pageId", 40);
  const pageSlug = text(formData, "page", 60);
  const version = Number.parseInt(text(formData, "version", 6), 10);

  if (!pageId || !Number.isFinite(version) || version < 1) redirect(back(pageSlug, { error: "version" }));

  const tenantSlug = await getTenantSlug();
  const result = await rollbackWebsitePage({
    tenantId: scope.tenantId,
    pageId,
    version,
    tenantSlug,
  });

  if (!result.ok) {
    logError("website.rollback_failed", { error: result.error });
    redirect(back(pageSlug, { error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.page_rollback",
    entityType: "website_page",
    entityId: pageId,
    after: { from: version, newVersion: result.version },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug, { saved: "rolled_back" }));
}

/** Branding + analytics/consent — 46.6 */
export async function saveBrandingAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const url = (key: string) => text(formData, key, 400);
  const fields = [url("logoUrl"), url("faviconUrl"), url("appIconUrl"), url("socialImageUrl")];

  if (fields.some((value) => value && !isHttpsUrl(value))) {
    redirect(`${BASE}?error=branding_url`);
  }

  const result = await saveBranding(scope.tenantId, {
    logoUrl: url("logoUrl") || null,
    faviconUrl: url("faviconUrl") || null,
    appIconUrl: url("appIconUrl") || null,
    socialImageUrl: url("socialImageUrl") || null,
    brandColor: url("brandColor") || null,
  });

  if (!result.ok) redirect(`${BASE}?error=${result.error}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.branding_save",
    entityType: "site_branding",
    entityId: scope.tenantId,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=branding`);
}

/** 46.7 — demo site ko wapas asli shakal par le aao (sirf demo tenant). */
export async function resetDemoSiteAction(_formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const result = await resetDemoSite(scope.tenantId);
  if (!result.ok) {
    logError("website.demo_reset_failed", { error: result.error });
    redirect(`${BASE}?error=demo_reset`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.demo_reset",
    entityType: "website_page",
    entityId: scope.tenantId,
    after: { preset: result.preset },
  });

  const tenantSlug = await getTenantSlug();
  if (tenantSlug) revalidateTag(siteTag(tenantSlug));
  revalidatePath(BASE);
  redirect(`${BASE}?saved=demo`);
}

export async function deletePageAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = text(formData, "id", 40);
  if (!id) redirect(back("", { error: "page_not_found" }));

  const result = await deleteWebsitePage(scope.tenantId, id);
  if (!result.ok) redirect(back("", { error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.page_deleted",
    entityType: "website_page",
    entityId: id,
  });

  revalidatePath(BASE);
  redirect(BASE);
}

export async function addSectionAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageSlug = text(formData, "page", 60);
  const pageId = text(formData, "pageId", 40);
  const kind = text(formData, "kind", 30);

  if (!pageId || !isSectionKind(kind)) redirect(back(pageSlug, { error: "kind" }));

  const result = await addWebsiteSection({
    tenantId: scope.tenantId,
    pageId,
    kind: kind as SectionKind,
    content: cleanSectionContent(kind as SectionKind, {}),
  });

  if (!result.ok) {
    logError("website.section_add_failed", { error: result.error });
    redirect(back(pageSlug, { error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.section_added",
    entityType: "website_section",
    entityId: result.id,
    after: { kind },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug, { section: result.id }));
}

export async function updateSectionAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageSlug = text(formData, "page", 60);
  const id = text(formData, "id", 40);
  const kind = text(formData, "kind", 30);

  if (!id || !isSectionKind(kind)) redirect(back(pageSlug, { error: "kind" }));

  const raw: Record<string, string> = {};
  for (const field of sectionDef(kind as SectionKind).fields) {
    raw[field.key] = String(formData.get(`field.${field.key}`) ?? "");
  }

  if (sectionIssues(kind as SectionKind, raw).length > 0) {
    redirect(back(pageSlug, { error: "content", section: id }));
  }

  const result = await updateWebsiteSection({
    tenantId: scope.tenantId,
    id,
    content: cleanSectionContent(kind as SectionKind, raw),
  });

  if (!result.ok) {
    logError("website.section_update_failed", { error: result.error });
    redirect(back(pageSlug, { error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.section_updated",
    entityType: "website_section",
    entityId: id,
    after: { kind },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug, { saved: "1" }));
}

export async function toggleSectionAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageSlug = text(formData, "page", 60);
  const id = text(formData, "id", 40);
  const visible = formData.get("isVisible") === "1";

  if (!id) redirect(back(pageSlug, { error: "section_not_found" }));

  const result = await updateWebsiteSection({
    tenantId: scope.tenantId,
    id,
    isVisible: visible,
  });

  if (!result.ok) redirect(back(pageSlug, { error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.section_visibility",
    entityType: "website_section",
    entityId: id,
    after: { visible },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug));
}

export async function moveSectionAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageSlug = text(formData, "page", 60);
  const id = text(formData, "id", 40);
  const direction = formData.get("direction") === "down" ? "down" : "up";

  if (!id) redirect(back(pageSlug, { error: "section_not_found" }));

  const result = await moveWebsiteSection(scope.tenantId, id, direction);
  if (!result.ok) redirect(back(pageSlug, { error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.section_moved",
    entityType: "website_section",
    entityId: id,
    after: { direction },
  });

  revalidatePath(BASE);
  redirect(back(pageSlug));
}

export async function removeSectionAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const pageSlug = text(formData, "page", 60);
  const id = text(formData, "id", 40);

  if (!id) redirect(back(pageSlug, { error: "section_not_found" }));

  const result = await removeWebsiteSection(scope.tenantId, id);
  if (!result.ok) redirect(back(pageSlug, { error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    action: "website.section_removed",
    entityType: "website_section",
    entityId: id,
  });

  revalidatePath(BASE);
  redirect(back(pageSlug));
}

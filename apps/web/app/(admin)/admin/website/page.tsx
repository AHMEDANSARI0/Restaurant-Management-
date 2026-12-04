import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getTenantSlug } from "@/lib/tenant";
import {
  loadBranding,
  loadDemoSites,
  loadWebsitePage,
  loadWebsitePages,
  loadWebsiteVersions,
} from "@/lib/website/data";
import {
  canMove,
  orderedSections,
  pagePath,
  SECTION_ORDER,
  sectionDef,
  sectionHeading,
  sectionIssues,
  sectionSummary,
  seoIssues,
} from "@/lib/website/sections";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icon } from "@/components/icons";
import {
  addSectionAction,
  deletePageAction,
  moveSectionAction,
  publishPageAction,
  removeSectionAction,
  resetDemoSiteAction,
  rollbackPageAction,
  saveBrandingAction,
  savePageAction,
  toggleSectionAction,
  updateSectionAction,
} from "./actions";

export const dynamic = "force-dynamic";

const FIELD_LIST = "min-h-[92px] w-full rounded-md border bg-background p-2 text-sm";

const ERROR_TEXT: Record<string, string> = {
  slug_taken: "This slug is already used",
  home_locked: "Home page cannot be removed",
  page_not_found: "That page no longer exists",
  section_not_found: "That section no longer exists",
  too_many_sections: "This page has too many sections",
  content: "Some fields need fixing: a required field is empty, text is too long, or a link is not https",
  seo_description: "SEO description cannot be longer than 180 characters",
  seo_title: "SEO title cannot be longer than 70 characters",
  og_image: "Share image must be a https link",
  slug: "Slug can use small letters, numbers and dashes only",
};

export default async function WebsitePage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; error?: string; saved?: string; section?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/website");

  const tenantSlug = (await getTenantSlug()) ?? "";
  const branding = await loadBranding(scope.tenantId);
  const demo = await loadDemoSites(scope.tenantId);
  const pages = await loadWebsitePages(scope.tenantId);
  const selected = params.page ? pages.find((page) => page.slug === params.page) : pages[0];
  const detail = selected ? await loadWebsitePage(scope.tenantId, { id: selected.id }) : null;
  const sections = detail ? orderedSections(detail.sections) : [];
  const versions = detail ? await loadWebsiteVersions(scope.tenantId, detail.page.id) : [];
  const published = pages.filter((page) => page.status === "published").length;
  const seo =
    detail && detail.page
      ? seoIssues(
          {
            title: detail.page.title,
            slug: detail.page.slug,
            seoTitle: detail.page.seoTitle,
            seoDescription: detail.page.seoDescription,
            ogImageUrl: detail.page.ogImageUrl,
          },
          sections.filter((section) => section.isVisible).length,
        )
      : [];

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="globe" title={tr("Website")} hint={tr("Apni website ke pages, sections aur SEO")} />

      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERROR_TEXT[params.error] ?? "That did not work. Try again.")}
        </p>
      ) : null}

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Saved")}</p>
      ) : null}

      {detail ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Publish & versions")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <form action={publishPageAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="pageId" value={detail.page.id} />
              <input type="hidden" name="page" value={detail.page.slug} />
              <label className="flex-1 text-xs">
                <span className="text-muted-foreground">{tr("Note (optional)")}</span>
                <input
                  name="note"
                  maxLength={120}
                  className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
                />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Schedule (khaali = abhi)")}</span>
                <input
                  type="datetime-local"
                  name="publishAt"
                  className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
                />
              </label>
              <Button type="submit" className="min-h-[40px]">
                {tr("Publish")}
              </Button>
            </form>

            {versions.length === 0 ? (
              <p className="text-muted-foreground">{tr("Abhi koi version nahi — pehli dafa publish karein.")}</p>
            ) : (
              <ul className="space-y-1">
                {versions.slice(0, 6).map((version) => (
                  <li
                    key={version.version}
                    className="flex flex-wrap items-center justify-between gap-2 border-b pb-1 last:border-0"
                  >
                    <span>
                      v{version.version} · {version.sections} {tr("sections")}
                      {version.note ? ` · ${version.note}` : ""}
                    </span>
                    <form action={rollbackPageAction}>
                      <input type="hidden" name="pageId" value={detail.page.id} />
                      <input type="hidden" name="page" value={detail.page.slug} />
                      <input type="hidden" name="version" value={version.version} />
                      <Button type="submit" variant="outline" className="min-h-[36px] text-xs">
                        {tr("Is par wapas")}
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {demo.isDemo ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Demo sites")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">{tr("Ek click mein demo site wapas asli shakal par")}</p>
            <ul className="flex flex-wrap gap-2">
              {demo.sites.map((site) => (
                <li key={site.slug}>
                  <a
                    href={`/site/${site.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[36px] items-center rounded-md border px-2 text-xs underline"
                  >
                    {site.name}
                  </a>
                </li>
              ))}
            </ul>
            <form action={resetDemoSiteAction}>
              <Button type="submit" variant="outline" className="min-h-[40px]">
                {tr("Demo site wapas asli shakal par")}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tr("Branding & links")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveBrandingAction} className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              <span className="text-muted-foreground">{tr("Logo (https link)")}</span>
              <input
                name="logoUrl"
                defaultValue={branding.logoUrl ?? ""}
                maxLength={400}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <label className="text-xs">
              <span className="text-muted-foreground">{tr("Favicon")}</span>
              <input
                name="faviconUrl"
                defaultValue={branding.faviconUrl ?? ""}
                maxLength={400}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <label className="text-xs">
              <span className="text-muted-foreground">{tr("App icon")}</span>
              <input
                name="appIconUrl"
                defaultValue={branding.appIconUrl ?? ""}
                maxLength={400}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <label className="text-xs">
              <span className="text-muted-foreground">{tr("Share image")}</span>
              <input
                name="socialImageUrl"
                defaultValue={branding.socialImageUrl ?? ""}
                maxLength={400}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <label className="text-xs">
              <span className="text-muted-foreground">{tr("Brand colour (#rrggbb)")}</span>
              <input
                name="brandColor"
                defaultValue={branding.brandColor ?? ""}
                maxLength={7}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <div className="flex items-end">
              <Button type="submit" className="min-h-[40px]">
                {tr("Branding save")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">
          {pages.length} {tr("pages")}
        </Badge>
        <Badge variant="outline">
          {published} {tr("published")}
        </Badge>
        {tenantSlug && selected ? (
          <a
            className="ms-auto text-xs underline"
            href={pagePath(tenantSlug, { slug: selected.slug, is_home: selected.isHome })}
            target="_blank"
            rel="noreferrer"
          >
            {tr("Open the site")}
          </a>
        ) : null}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Pages")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {pages.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("No page yet — create one to start")}</p>
          ) : (
            <form action="/admin/website" method="get" className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <Label htmlFor="page-select">{tr("Page")}</Label>
                <select
                  id="page-select"
                  name="page"
                  defaultValue={selected?.slug ?? ""}
                  className="mt-1 h-10 w-full rounded-md border bg-background px-2 text-sm"
                >
                  {pages.map((page) => (
                    <option key={page.id} value={page.slug}>
                      {page.title}
                      {page.isHome ? ` · ${tr("Home")}` : ""}
                      {page.status === "draft" ? ` · ${tr("Draft")}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" variant="outline">
                {tr("Open")}
              </Button>
            </form>
          )}

          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">{tr("New page")}</summary>
            <form action={savePageAction} className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="new-title">{tr("Title")}</Label>
                <Input id="new-title" name="title" maxLength={80} required />
              </div>
              <div>
                <Label htmlFor="new-slug">{tr("Slug")}</Label>
                <Input id="new-slug" name="slug" maxLength={50} placeholder="about" />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit">{tr("Save")}</Button>
              </div>
            </form>
          </details>
        </CardContent>
      </Card>

      {detail ? (
        <>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                {tr("Page settings")} · {detail.page.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1">
                <Badge variant={detail.page.status === "published" ? "default" : "secondary"}>
                  {detail.page.status === "published" ? tr("Published") : tr("Draft")}
                </Badge>
                {detail.page.isHome ? <Badge variant="outline">{tr("Home")}</Badge> : null}
                {seo.map((issue) => (
                  <Badge key={issue} variant="destructive">
                    {tr(
                      issue === "no_sections"
                        ? "No visible section"
                        : issue === "no_description"
                          ? "No SEO description"
                          : "SEO description too long",
                    )}
                  </Badge>
                ))}
              </div>

              <form action={savePageAction} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="id" value={detail.page.id} />
                <div>
                  <Label htmlFor="page-title">{tr("Title")}</Label>
                  <Input id="page-title" name="title" defaultValue={detail.page.title} maxLength={80} required />
                </div>
                <div>
                  <Label htmlFor="page-slug">{tr("Slug")}</Label>
                  <Input id="page-slug" name="slug" defaultValue={detail.page.slug} maxLength={50} />
                </div>
                <div>
                  <Label htmlFor="page-status">{tr("Status")}</Label>
                  <select
                    id="page-status"
                    name="status"
                    defaultValue={detail.page.status}
                    className="mt-1 h-10 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="draft">{tr("Draft")}</option>
                    <option value="published">{tr("Published")}</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="page-seo-title">{tr("SEO title")}</Label>
                  <Input
                    id="page-seo-title"
                    name="seoTitle"
                    defaultValue={detail.page.seoTitle ?? ""}
                    maxLength={70}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="page-seo-description">{tr("SEO description")}</Label>
                  <textarea
                    id="page-seo-description"
                    name="seoDescription"
                    defaultValue={detail.page.seoDescription ?? ""}
                    maxLength={180}
                    className={FIELD_LIST}
                  />
                </div>
                <div>
                  <Label htmlFor="page-og">{tr("Share image (https link)")}</Label>
                  <Input
                    id="page-og"
                    name="ogImageUrl"
                    type="url"
                    defaultValue={detail.page.ogImageUrl ?? ""}
                    maxLength={300}
                  />
                </div>
                <div className="flex items-end gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="makeHome" value="1" defaultChecked={detail.page.isHome} />
                    {tr("Make this the home page")}
                  </label>
                </div>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button type="submit">{tr("Save")}</Button>
                </div>
              </form>

              {!detail.page.isHome ? (
                <form action={deletePageAction}>
                  <input type="hidden" name="id" value={detail.page.id} />
                  <Button type="submit" variant="outline">
                    {tr("Delete page")}
                  </Button>
                </form>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{tr("Sections")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {sections.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("No section yet — add the first one below")}</p>
              ) : null}

              {sections.map((section) => {
                const def = sectionDef(section.kind);
                const summary = sectionSummary(section.kind, section.content);
                const issues = sectionIssues(section.kind, section.content);

                return (
                  <div key={section.id} className="rounded-md border">
                    <div className="flex flex-wrap items-center gap-2 p-2 text-sm">
                      <Icon name={def.icon} className="size-4 text-muted-foreground" />
                      <span className="font-medium">{tr(def.label)}</span>
                      <span className="truncate text-muted-foreground">
                        {sectionHeading(section.kind, section.content)}
                        {summary ? <span className="hidden sm:inline"> · {summary}</span> : null}
                      </span>
                      {!section.isVisible ? <Badge variant="secondary">{tr("Hidden")}</Badge> : null}
                      {issues.length > 0 ? <Badge variant="destructive">{tr("Needs attention")}</Badge> : null}
                      <div className="ms-auto flex items-center gap-1">
                        <form action={moveSectionAction}>
                          <input type="hidden" name="page" value={detail.page.slug} />
                          <input type="hidden" name="id" value={section.id} />
                          <input type="hidden" name="direction" value="up" />
                          <Button
                            type="submit"
                            variant="outline"
                            size="sm"
                            disabled={!canMove(sections, section.id, "up")}
                            aria-label={tr("Move up")}
                          >
                            <Icon name="arrow-up" />
                          </Button>
                        </form>
                        <form action={moveSectionAction}>
                          <input type="hidden" name="page" value={detail.page.slug} />
                          <input type="hidden" name="id" value={section.id} />
                          <input type="hidden" name="direction" value="down" />
                          <Button
                            type="submit"
                            variant="outline"
                            size="sm"
                            disabled={!canMove(sections, section.id, "down")}
                            aria-label={tr("Move down")}
                          >
                            <Icon name="arrow-down" />
                          </Button>
                        </form>
                        <form action={toggleSectionAction}>
                          <input type="hidden" name="page" value={detail.page.slug} />
                          <input type="hidden" name="id" value={section.id} />
                          <input type="hidden" name="isVisible" value={section.isVisible ? "0" : "1"} />
                          <Button type="submit" variant="outline" size="sm">
                            {section.isVisible ? tr("Hide") : tr("Show")}
                          </Button>
                        </form>
                        <form action={removeSectionAction}>
                          <input type="hidden" name="page" value={detail.page.slug} />
                          <input type="hidden" name="id" value={section.id} />
                          <Button type="submit" variant="outline" size="sm">
                            {tr("Remove")}
                          </Button>
                        </form>
                      </div>
                    </div>

                    <details className="border-t p-2" open={params.section === section.id}>
                      <summary className="cursor-pointer text-sm text-muted-foreground">{tr("Edit")}</summary>
                      <form action={updateSectionAction} className="mt-2 grid gap-2 sm:grid-cols-2">
                        <input type="hidden" name="page" value={detail.page.slug} />
                        <input type="hidden" name="id" value={section.id} />
                        <input type="hidden" name="kind" value={section.kind} />

                        {def.fields.map((field) => (
                          <div key={field.key} className={field.type === "text" ? "" : "sm:col-span-2"}>
                            <Label htmlFor={`${section.id}-${field.key}`}>
                              {tr(field.label)}
                              {field.required ? " *" : ""}
                            </Label>
                            {field.type === "text" || field.type === "url" ? (
                              <Input
                                id={`${section.id}-${field.key}`}
                                name={`field.${field.key}`}
                                type={field.type === "url" ? "url" : "text"}
                                defaultValue={section.content[field.key] ?? ""}
                                maxLength={field.maxLength}
                              />
                            ) : (
                              <textarea
                                id={`${section.id}-${field.key}`}
                                name={`field.${field.key}`}
                                defaultValue={section.content[field.key] ?? ""}
                                maxLength={field.maxLength}
                                className={FIELD_LIST}
                              />
                            )}
                          </div>
                        ))}

                        <div className="sm:col-span-2">
                          <Button type="submit">{tr("Save")}</Button>
                        </div>
                      </form>
                    </details>
                  </div>
                );
              })}

              <form action={addSectionAction} className="flex flex-wrap items-end gap-2 border-t pt-3">
                <input type="hidden" name="page" value={detail.page.slug} />
                <input type="hidden" name="pageId" value={detail.page.id} />
                <div className="min-w-[200px] flex-1">
                  <Label htmlFor="section-kind">{tr("Add section")}</Label>
                  <select
                    id="section-kind"
                    name="kind"
                    className="mt-1 h-10 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    {SECTION_ORDER.map((kind) => (
                      <option key={kind} value={kind}>
                        {tr(sectionDef(kind).label)}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" variant="outline">
                  {tr("Add")}
                </Button>
              </form>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

import { headers } from "next/headers";
import { getTenantSlug } from "@/lib/tenant";
import { loadSiteSitemap } from "@/lib/website/data";
import { baseUrlFromHeaders } from "@/lib/website/seo";
import { sitemapEntries } from "@/lib/website/sections";

export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(): Promise<Response> {
  const tenantSlug = await getTenantSlug();
  const headerStore = await headers();
  const baseUrl = baseUrlFromHeaders(headerStore.get("host"), headerStore.get("x-forwarded-proto"));

  const pages = tenantSlug ? await loadSiteSitemap(tenantSlug) : [];
  const entries = tenantSlug ? sitemapEntries(baseUrl, tenantSlug, pages) : [];

  const urls = entries
    .map((entry) => {
      const lastModified = entry.lastModified ? new Date(entry.lastModified).toISOString() : null;
      return [
        "  <url>",
        `    <loc>${escapeXml(entry.url)}</loc>`,
        ...(lastModified ? [`    <lastmod>${lastModified}</lastmod>`] : []),
        `    <priority>${entry.priority}</priority>`,
        "  </url>",
      ].join("\n");
    })
    .join("\n");

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    "</urlset>",
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    },
  });
}

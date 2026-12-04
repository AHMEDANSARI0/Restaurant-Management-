import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { loadPublicSite } from "@/lib/website/data";
import { loadSiteLive } from "@/lib/website/marketing";
import { SiteView } from "@/components/public/website/site-view";
import {
  basePathFor,
  baseUrlFromHeaders,
  buildSiteJsonLd,
  buildSiteMetadata,
  jsonLdScript,
} from "@/lib/website/seo";

export const dynamic = "force-dynamic";

type Params = {
  params: Promise<{ slug: string; page?: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function requestBaseUrl(): Promise<string> {
  const headerStore = await headers();
  return baseUrlFromHeaders(headerStore.get("host"), headerStore.get("x-forwarded-proto"));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, page } = await params;
  const site = await loadPublicSite(slug, page);
  if (!site) return { title: "Page not found", robots: { index: false, follow: false } };

  return buildSiteMetadata(site, await requestBaseUrl());
}

export default async function SiteHomePage({ params, searchParams }: Params) {
  const { slug, page } = await params;
  const search = await searchParams;
  const tr = await getTr();
  const site = await loadPublicSite(slug, page);
  if (!site) notFound();

  const baseUrl = await requestBaseUrl();
  const live = await loadSiteLive(
    slug,
    basePathFor(slug, site.page),
    search,
  );

  const headerStore = await headers();
  const jsonLd = buildSiteJsonLd(site, baseUrl, live);

  return (
    <>
      <script
        type="application/ld+json"
        nonce={headerStore.get("x-nonce") ?? undefined}
        dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }}
      />
      <SiteView site={site} tr={tr} live={live} />
    </>
  );
}

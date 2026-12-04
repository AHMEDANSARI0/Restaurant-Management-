import { headers } from "next/headers";
import { baseUrlFromHeaders } from "@/lib/website/seo";

export const dynamic = "force-dynamic";

const PRIVATE_PATHS = ["/admin", "/pos", "/kds", "/waiter", "/shift", "/print", "/api", "/login", "/pin"];

export async function GET(): Promise<Response> {
  const headerStore = await headers();
  const baseUrl = baseUrlFromHeaders(headerStore.get("host"), headerStore.get("x-forwarded-proto"));

  const lines = [
    "User-agent: *",
    "Allow: /",
    ...PRIVATE_PATHS.map((path) => `Disallow: ${path}`),
    "",
    `Sitemap: ${baseUrl}/sitemap.xml`,
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    },
  });
}

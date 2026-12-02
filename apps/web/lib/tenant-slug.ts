export function resolveTenantSlug(host: string, devTenantSlug?: string): string | null {
  const hostname = host.split(":")[0]?.toLowerCase() ?? "";
  if (!hostname) return null;

  if (hostname.endsWith(".localhost")) return hostname.split(".")[0] ?? null;

  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return devTenantSlug?.trim() || null;
  }

  if (hostname.endsWith(".vercel.app")) return null;

  const parts = hostname.split(".");
  return parts.length >= 3 ? (parts[0] ?? null) : null;
}

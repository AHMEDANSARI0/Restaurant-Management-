import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const MARKERS = [/@\/lib\/supabase\/admin/, /SUPABASE_SERVICE_ROLE_KEY/];

export function scanServiceRoleUsage(root) {
  const webDir = join(root, "apps/web");
  const hits = [];
  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry === "node_modules" || entry === ".next") continue;
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|mjs)$/.test(entry)) continue;
      const text = readFileSync(full, "utf8");
      if (MARKERS.some((re) => re.test(text))) hits.push(relative(root, full).split("\\").join("/"));
    }
  }
  walk(webDir);
  return hits.sort();
}

export function compareAllowlist(actual, allowlist) {
  const allowed = new Set(Object.keys(allowlist));
  const current = new Set(actual);
  const unlisted = actual.filter((f) => !allowed.has(f));
  const stale = [...allowed].filter((f) => !current.has(f));
  return { unlisted, stale };
}

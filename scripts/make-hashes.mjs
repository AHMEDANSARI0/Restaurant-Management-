#!/usr/bin/env node
/**
 * scripts/file-hashes.json banata hai — har tracked file ka sha256.
 *
 * Kyun: patchers alag alag din bane, aur ek patcher jis file ko chhor de wo purani
 * reh jati hai (Phase 52 par yahi hua: waiter.ts purani, kds/data.ts purani).
 * Ab `npm run check:drift` foran batata hai kaun si file purani ya ghayab hai.
 */
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const EXCLUDE = [
  /^node_modules\//,
  /^\.next\//,
  /^\.phase\d+\.mjs$/,
  /^phase-\d+/,
  /^\.phase\d+-backup\//,
  /^apps\/web\/\.next\//,
  /^coverage\//,
  /^scripts\/file-hashes\.json$/,
  // Generated artifacts — har `npm run audit` / `npm run sql:all` inhein dobara likhta hai,
  // is liye hash ka hissa nahi bante (warna har run par jhoota drift).
  /^docs\/DEAD-UI\.md$/,
  /^docs\/SURFACES\.md$/,
  /^docs\/audit-surfaces\.json$/,
  /^docs\/dead-ui\.json$/,
  /^supabase\/all-migrations\.sql$/,
];

let tracked = [];
try {
  tracked = execSync("git ls-files", { cwd: root, encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
} catch {
  console.error("git ls-files nahi chala — git repo se chalayein.");
  process.exit(1);
}

const files = {};
for (const relative of tracked) {
  if (EXCLUDE.some((pattern) => pattern.test(relative))) continue;
  const absolute = join(root, relative);
  if (!existsSync(absolute)) continue;
  files[relative] = createHash("sha256").update(readFileSync(absolute)).digest("hex").slice(0, 16);
}

let commit = "unknown";
try {
  commit = execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
} catch {
  /* ignore */
}

const payload = { generatedAt: new Date().toISOString().slice(0, 10), commit, count: Object.keys(files).length, files };
writeFileSync(join(root, "scripts/file-hashes.json"), JSON.stringify(payload, null, 2) + "\n");
console.log(`✓ scripts/file-hashes.json — ${payload.count} files @ ${commit}`);

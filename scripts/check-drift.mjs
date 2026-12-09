#!/usr/bin/env node
/**
 * `npm run check:drift` — repository ki har file scripts/file-hashes.json se milayein.
 *
 * Kyun: patchers phases ke darmiyan chalti hain. Agar kisi phase ne koi file chhori,
 * to repo "adhi nayi adhi purani" ho jati hai — tsc/test red, wajah samajh nahi aati.
 * Yeh script seedha naam leti hai.
 *
 *   node scripts/check-drift.mjs           (drift mile to exit 1)
 *   node scripts/check-drift.mjs --soft    (sirf report, exit 0)
 */
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const soft = process.argv.includes("--soft");
const manifestPath = join(root, "scripts/file-hashes.json");

if (!existsSync(manifestPath)) {
  console.error("scripts/file-hashes.json nahi mila — pehle `npm run hashes:make`.");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const missing = [];
const different = [];

for (const [relative, expected] of Object.entries(manifest.files)) {
  const absolute = join(root, relative);
  if (!existsSync(absolute)) {
    missing.push(relative);
    continue;
  }
  const actual = createHash("sha256").update(readFileSync(absolute)).digest("hex").slice(0, 16);
  if (actual !== expected) different.push(relative);
}

console.log(`manifest: ${manifest.count} files @ ${manifest.commit}\n`);
if (missing.length === 0 && different.length === 0) {
  console.log("OK    koi drift nahi — sab files manifest se milti hain.");
  process.exit(0);
}

if (missing.length) {
  console.log(`GHAYAB (${missing.length}):`);
  for (const file of missing) console.log("  - " + file);
}
if (different.length) {
  console.log(`\nPURANI / BADLI HUI (${different.length}):`);
  for (const file of different) console.log("  - " + file);
}
console.log("\nYeh files agla patcher theek karta hai. Phases agle agle chalayein (50 → 51 → 52).");
process.exit(soft ? 0 : 1);

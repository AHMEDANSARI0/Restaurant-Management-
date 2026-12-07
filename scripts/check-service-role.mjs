#!/usr/bin/env node
// Service-role (admin client) ka inventory check.
// Fail karta hai jab: (a) koi nayi file admin client import kare aur allowlist mein na ho,
// (b) allowlist mein aisi file ho jo ab admin client use nahi karti (list saaf rahe).
import { readFileSync } from "node:fs";
import { compareAllowlist, scanServiceRoleUsage } from "./lib/service-role-scan.mjs";

const root = process.cwd();
const allowlist = JSON.parse(readFileSync(`${root}/scripts/service-role-allowlist.json`, "utf8")).paths;
const actual = scanServiceRoleUsage(root);
const { unlisted, stale } = compareAllowlist(actual, allowlist);

console.log(`service-role files: ${actual.length} (allowlist: ${Object.keys(allowlist).length})`);
if (unlisted.length) {
  console.error("\nFAIL  ye files admin client use karti hain magar allowlist mein nahi:");
  for (const f of unlisted) console.error(`  - ${f}`);
  console.error("  → scripts/service-role-allowlist.json mein reason ke sath add karein, ya user-scoped client par shift karein.");
}
if (stale.length) {
  console.error("\nFAIL  allowlist mein purani entries jo ab admin client use nahi karti:");
  for (const f of stale) console.error(`  - ${f}`);
  console.error("  → inhe allowlist se nikaal dein (list sach bole).");
}
if (!unlisted.length && !stale.length) console.log("OK    inventory allowlist ke mutabiq hai");
process.exit(unlisted.length || stale.length ? 1 : 0);

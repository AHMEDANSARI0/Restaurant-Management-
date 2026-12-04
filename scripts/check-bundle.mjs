#!/usr/bin/env node
/**
 * npm run budget
 *
 * Build ke baad JS/CSS ka total size budget se milata hai.
 * Budget se zyada ho to exit 1 (CI fail) — warnings ke saath.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET = JSON.parse(readFileSync(join(ROOT, "scripts", "bundle-budget.json"), "utf8"));
const STATIC_DIR = join(ROOT, "apps", "web", ".next", "static");

function total(dir, extension) {
  if (!existsSync(dir)) return 0;
  let bytes = 0;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) bytes += total(path, extension);
    else if (entry.name.endsWith(extension)) bytes += statSync(path).size;
  }

  return bytes;
}

function largest(dir, extension) {
  if (!existsSync(dir)) return 0;
  let bytes = 0;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) bytes = Math.max(bytes, largest(path, extension));
    else if (entry.name.endsWith(extension)) bytes = Math.max(bytes, statSync(path).size);
  }

  return bytes;
}

if (!existsSync(STATIC_DIR)) {
  console.log("! Build pehle chalayein: npm run build (apps/web/.next nahi mila)");
  process.exit(1);
}

const chunksKb = Math.round(total(join(STATIC_DIR, "chunks"), ".js") / 1024);
const singleKb = Math.round(largest(join(STATIC_DIR, "chunks"), ".js") / 1024);
const cssKb = Math.round(total(join(STATIC_DIR, "css"), ".css") / 1024);

const checks = [
  { name: "JS chunks (total)", value: chunksKb, budget: BUDGET.chunksKb },
  { name: "JS largest chunk", value: singleKb, budget: BUDGET.singleChunkKb },
  { name: "CSS", value: cssKb, budget: BUDGET.cssKb },
];

let failed = false;
for (const check of checks) {
  const status = check.value <= check.budget ? "OK  " : "FAIL";
  if (status === "FAIL") failed = true;
  console.log(`${status} ${check.name}: ${check.value} KB / ${check.budget} KB`);
}

process.exit(failed ? 1 : 0);

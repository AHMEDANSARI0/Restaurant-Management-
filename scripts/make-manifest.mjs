#!/usr/bin/env node
/**
 * npm run manifest
 *
 * Phase 26 — repo ki "expected files" ki list banata hai:
 *     scripts/expected-files.json
 *
 * Faida: `npm run verify` sirf imports nahi, balke har file check kar sakta hai.
 * Agar kisi ki copy se koi file gum ho jaye (jaise Windows par notifications ka
 * poora folder), to verify ek hi baar mein poori list dikha deta hai.
 *
 * Git ho to `git ls-files` (sirf tracked files), warna folder walk.
 *
 *     npm run manifest
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "scripts", "expected-files.json");

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".phase-backup",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".vercel",
  "backups",
]);

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".well-known") {
      if (entry.isDirectory()) continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, files);
    } else if (!entry.name.endsWith(".sql") || !full.includes("all-migrations")) {
      files.push(relative(ROOT, full).replace(/\\/g, "/"));
    }
  }
  return files;
}

function trackedFiles() {
  try {
    const out = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
    const list = out.split("\n").map((line) => line.trim()).filter(Boolean);
    if (list.length > 0) return list;
  } catch {
    // git nahi hai — walk par jaate hain
  }
  return walk(ROOT);
}

const files = trackedFiles()
  // list khud bhi shamil ho (pehli dafa ye file untracked hoti hai)
  .concat("scripts/expected-files.json")
  .filter((path) => !path.startsWith("node_modules/"))
  // generated / local files jo har copy mein nahi hoti
  .filter((path) => path !== "supabase/all-migrations.sql")
  .filter((path) => !path.endsWith(".env.local"))
  .sort();

let commit = null;
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
} catch {
  commit = null;
}

writeFileSync(
  OUT,
  `${JSON.stringify({ commit, generatedAt: new Date().toISOString().slice(0, 10), files }, null, 2)}\n`,
  "utf8",
);

process.stdout.write(`\nexpected-files.json likhi gayi — ${files.length} files${commit ? ` (${commit})` : ""}\n`);
if (!existsSync(OUT)) process.exit(1);

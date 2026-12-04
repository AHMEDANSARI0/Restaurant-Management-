#!/usr/bin/env node
/**
 * npm run verify
 *
 * Phase 25 — "meri copy adhoori to nahi?" Ek hi command jo batati hai:
 *   1. koi source file missing hai (jo kisi doosri file ne import ki ho)
 *   2. koi migration missing hai (ya tarteeb se nahi hai)
 *   3. `supabase/all-migrations.sql` bana hua hai ya nahi
 *   4. `.env.local` mojood hai ya nahi
 *
 * Kab zaroorat: `npm test` mein "Cannot find module .../lib/..." jaisa error aaye,
 * ya zip/phase apply karne ke baad shak ho ke sab files aayin.
 *
 * Ye script sirf PADHTA hai — kuch banata ya badalta nahi.
 *
 *     npm run verify
 *     npm run verify -- --quiet      (sirf masle)
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const QUIET = process.argv.includes("--quiet");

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
]);

const EXTENSIONS = [".ts", ".tsx", ".mjs", ".js", ".jsx", ".json", ".d.ts"];
const INDEX_FILES = ["/index.ts", "/index.tsx", "/index.js", "/index.mjs"];

function log(message = "") {
  process.stdout.write(`${message}\n`);
}

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".well-known") {
      if (entry.isDirectory()) continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, files);
    } else if (/\.(ts|tsx|mjs|cjs|js|jsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/** `import ... from "x"` aur `import("x")` — dono. */
function importsOf(text) {
  const found = new Set();
  const patterns = [/(?:from|import)\s+["']([^"']+)["']/g, /import\(\s*["']([^"']+)["']\s*\)/g];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

function isLocal(spec) {
  return spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("@/");
}

function resolvesToFile(base) {
  if (existsSync(base) && statSync(base).isFile()) return true;
  for (const ext of EXTENSIONS) {
    if (existsSync(base + ext)) return true;
  }
  if (existsSync(base) && statSync(base).isDirectory()) {
    for (const index of INDEX_FILES) {
      if (existsSync(base + index)) return true;
    }
    // package.json "main" wali folders bhi chalti hain
    if (existsSync(join(base, "package.json"))) return true;
  }
  return false;
}

function resolveSpec(fromFile, spec) {
  if (spec.startsWith("@/")) return join(ROOT, "apps", "web", spec.slice(2));
  return resolve(dirname(fromFile), spec);
}

function checkImports() {
  const roots = [join(ROOT, "apps", "web"), join(ROOT, "tests"), join(ROOT, "packages"), join(ROOT, "scripts")];
  const files = roots.flatMap((dir) => walk(dir));
  const missing = [];

  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const spec of importsOf(text)) {
      if (!isLocal(spec)) continue;
      const target = resolveSpec(file, spec);
      if (!resolvesToFile(target)) {
        missing.push({ file: relative(ROOT, file), spec });
      }
    }
  }

  return { checked: files.length, missing };
}

/** Phase 26 — repo ki expected files ki list (npm run manifest se banti hai). */
function checkManifest() {
  const file = join(ROOT, "scripts", "expected-files.json");
  if (!existsSync(file)) return { checked: 0, missing: [], commit: null };

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { checked: 0, missing: [], commit: null, broken: true };
  }

  const files = Array.isArray(manifest.files) ? manifest.files : [];
  const missing = files.filter((path) => !existsSync(join(ROOT, path)));

  return { checked: files.length, missing, commit: manifest.commit ?? null };
}

function checkMigrations() {
  const scriptPath = join(ROOT, "scripts", "combine-migrations.mjs");
  const migrationsDir = join(ROOT, "supabase", "migrations");

  const order = existsSync(scriptPath)
    ? [...readFileSync(scriptPath, "utf8").matchAll(/"(\d{3,4}_[a-z0-9_]+\.sql)"/g)].map((m) => m[1])
    : [];

  const onDisk = existsSync(migrationsDir)
    ? readdirSync(migrationsDir).filter((file) => file.endsWith(".sql")).sort()
    : [];

  const missing = order.filter((name) => !onDisk.includes(name));
  const unlisted = onDisk.filter((name) => !order.includes(name));

  return {
    order,
    onDisk,
    missing,
    unlisted,
    combined: existsSync(join(ROOT, "supabase", "all-migrations.sql")),
    env: existsSync(join(ROOT, "apps", "web", ".env.local")),
  };
}

function main() {
  log("");
  log("Install verify — copy poori hai ya nahi");
  log("-------------------------------------");

  const imports = checkImports();
  const manifest = checkManifest();
  const migrations = checkMigrations();

  if (manifest.checked === 0) {
    log("!    expected-files  list nahi mili — chalein: npm run manifest");
  } else if (manifest.missing.length === 0) {
    log(`OK   expected      ${manifest.checked} files ki list mein se sab mojood`);
  } else {
    log(`FAIL expected      ${manifest.missing.length} / ${manifest.checked} files missing`);
    for (const path of manifest.missing.slice(0, 40)) log(`     ${path}`);
    if (manifest.missing.length > 40) log(`     ... aur ${manifest.missing.length - 40}`);
    log("     Hal: `node phase-26.mjs` (repair) — ye script ghayab files wapas likh deti hai.");
  }

  if (imports.missing.length === 0) {
    log(`OK   imports      ${imports.checked} files dekhi, koi missing nahi`);
  } else {
    log(`FAIL imports      ${imports.missing.length} missing`);
    for (const row of imports.missing.slice(0, 40)) {
      log(`     ${row.file}  →  ${row.spec}`);
    }
    if (imports.missing.length > 40) log(`     ... aur ${imports.missing.length - 40}`);
    log("     Hal: ye files zip se dobara nikaalein, ya jis phase ne ye file di thi wo phase dobara chalayein.");
  }

  if (migrations.missing.length === 0) {
    log(`OK   migrations   ${migrations.onDisk.length} files, sab tarteeb se`);
  } else {
    log(`FAIL migrations   missing: ${migrations.missing.join(", ")}`);
    log("     Hal: migrations ka folder zip se dobara nikaalein (supabase/migrations).");
  }

  if (migrations.unlisted.length > 0) {
    log(`!    migrations   list mein nahi magar mojood: ${migrations.unlisted.join(", ")}`);
    log("     (npm run sql:all inhein bhi aakhir mein jod deta hai)");
  }

  if (migrations.combined) {
    log("OK   all-migrations.sql  mojood (Supabase mein ek hi paste)");
  } else {
    log("!    all-migrations.sql  nahi bana — chalein: npm run sql:all");
    log("     (tests ke liye zaroori nahi, sirf Supabase paste ke liye aasani)");
  }

  if (migrations.env) {
    log("OK   .env.local   mojood");
  } else {
    log("!    .env.local   nahi mila — chalein: npm run setup");
  }

  const problems = imports.missing.length + migrations.missing.length + manifest.missing.length;
  log("");
  log(problems === 0 ? "Sab theek hai — npm test chala sakte hain." : `✗ ${problems} masle — upar dekhein.`);
  log("");

  if (problems > 0) process.exit(1);
}

main();

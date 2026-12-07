#!/usr/bin/env node
// M0 audit pack installer.
// Usage (repo root se):
//   node install-m0-audit-pack.mjs            -> isi folder ko target maanta hai
//   node install-m0-audit-pack.mjs D:\restaurant-saas
// Safe: files overwrite, package.json scripts + ci.yml idempotent patch, kuch delete nahi hota.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(process.argv[2] ?? process.cwd());

const FILES = [
  "scripts/audit-ui.mjs",
  "scripts/audit-surfaces.mjs",
  "docs/FUNCTIONAL-AUDIT.md",
  "docs/PLAN.md",
  "docs/M0-PREFLIGHT.md",
  "docs/adr/0001-scope-and-owner-decisions.md",
  "docs/adr/0002-billing-engine-rewrite-scope.md",
];

function die(msg) {
  console.error(`\n  FAIL  ${msg}\n`);
  process.exit(1);
}

if (!existsSync(join(target, "package.json"))) die(`${target} ke andar package.json nahi mila — repo root se chalayein.`);
if (!existsSync(join(target, "apps/web"))) die(`${target} ke andar apps/web nahi mila — yeh repo root nahi lagta.`);

let copied = 0;
for (const rel of FILES) {
  const src = join(here, "files", rel);
  if (!existsSync(src)) die(`pack mein ${rel} nahi mila — pack adhoora hai.`);
  const dest = join(target, rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  copied += 1;
  console.log(`  OK    ${rel}`);
}

const pkgPath = join(target, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.scripts = pkg.scripts ?? {};
const before = JSON.stringify(pkg.scripts);
pkg.scripts["audit:ui"] = "node scripts/audit-ui.mjs";
pkg.scripts["audit:surfaces"] = "node scripts/audit-surfaces.mjs";
pkg.scripts.audit = "npm run audit:ui && npm run audit:surfaces";
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
console.log(before === JSON.stringify(pkg.scripts) ? "  OK    package.json (pehle se mojood)" : "  OK    package.json — audit scripts add ho gaye");

const ciPath = join(target, ".github/workflows/ci.yml");
if (existsSync(ciPath) && statSync(ciPath).isFile()) {
  const ci = readFileSync(ciPath, "utf8");
  if (ci.includes("npm run audit")) {
    console.log("  OK    ci.yml (pehle se mojood)");
  } else if (ci.includes("      - run: npm test\n")) {
    writeFileSync(
      ciPath,
      ci.replace(
        "      - run: npm test\n",
        "      - run: npm test\n      - run: npm run audit\n      - run: git diff --exit-code docs/DEAD-UI.md docs/SURFACES.md\n",
      ),
    );
    console.log("  OK    ci.yml — audit step add ho gaya");
  } else {
    console.log("  WARN  ci.yml mila magar anchor nahi mila — step manually add karein: npm run audit");
  }
} else {
  console.log("  WARN  .github/workflows/ci.yml nahi mila — CI step skip");
}

console.log(`\n  ${copied} files copy ho gayin. Ab chalayein:\n\n    npm run audit\n    npm run typecheck && npm run lint && npm test\n`);

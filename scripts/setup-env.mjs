#!/usr/bin/env node
/**
 * npm run setup
 *
 * .env.local banata hai (ya adhoori values bharta hai) aur SESSION_SECRET khud generate karta hai.
 * Windows / Mac / Linux — sab par chalta hai.
 */

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLE = join(ROOT, ".env.example");
// Next.js ka project root `apps/web` hai — env file wahin honi chahiye
// (middleware/edge runtime sirf wahi file padhta hai).
const TARGET = join(ROOT, "apps", "web", ".env.local");
const LEGACY_TARGET = join(ROOT, ".env.local");

const PLACEHOLDERS = [
  "your-project.supabase.co",
  "your-anon-key",
  "your-service-role-key",
  "change-me",
];

const NEEDS_USER = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];

function log(message = "") {
  process.stdout.write(`${message}\n`);
}

function parseEnv(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (match) map.set(match[1], match[2].trim());
  }
  return map;
}

function isPlaceholder(value) {
  if (!value) return true;
  return PLACEHOLDERS.some((needle) => value.includes(needle));
}

async function main() {
  log("");
  log("Restaurant SaaS — environment setup");
  log("-----------------------------------");

  if (!existsSync(EXAMPLE)) {
    const rootMisplaced = [join(ROOT, ".env"), join(ROOT, ".env.local")].filter((path) => existsSync(path));
    log("✗ .env.example nahi mila — ye file template hai, ise delete/rename nahi karna.");
    if (rootMisplaced.length > 0) {
      log("");
      log(`  Aap ke root mein ye file mili: ${rootMisplaced.map((path) => path.replace(ROOT + "/", "").replace(ROOT + "\\", "")).join(", ")}`);
      log("  • Template wapas laayein:  git checkout -- .env.example");
      if (rootMisplaced.some((path) => path.endsWith(".env"))) {
        log("  • Us .env mein values bhar di hain?  ren .env .env.local   (phir setup khud apps/web/.env.local par shift kar dega)");
      }
      log("  • Kuch bhara nahi?  del .env");
    } else {
      log("  Hal: `git checkout -- .env.example` (ya project root se `npm run setup` chalayein).");
    }
    process.exit(1);
  }

  const example = await readFile(EXAMPLE, "utf8");

  // Purani jagah (repo root) par file ho aur nayi jagah khaali ho to shift kar dein.
  let existingText = existsSync(TARGET) ? await readFile(TARGET, "utf8") : "";
  if (!existingText && existsSync(LEGACY_TARGET)) {
    existingText = await readFile(LEGACY_TARGET, "utf8");
    log("• root .env.local mili — apps/web/.env.local par shift kar di ja rahi hai (Next wahin padhta hai).");
  }
  const existing = parseEnv(existingText);
  const template = parseEnv(example);

  if (existsSync(TARGET)) {
    log("• .env.local pehle se mojood hai — sirf khaali values bhari jayengi (baqi chhed nahi chhori jayengi).");
  } else {
    log("• .env.local banaya ja raha hai (.env.example se).");
  }

  const lines = (existingText || example).split(/\r?\n/);
  const generated = [];

  const output = lines.map((line) => {
    const match = line.match(/^(\s*)([A-Z0-9_]+)(\s*=\s*)(.*)$/);
    if (!match) return line;

    const [, prefix, key, equals, rawValue] = match;
    const current = (existing.get(key) ?? rawValue).trim();
    const templateValue = (template.get(key) ?? "").trim();

    if (key === "SESSION_SECRET" && isPlaceholder(current)) {
      const secret = randomBytes(36).toString("base64url");
      generated.push("SESSION_SECRET");
      return `${prefix}${key}${equals}${secret}`;
    }

    if (!current && templateValue) return `${prefix}${key}${equals}${templateValue}`;
    return `${prefix}${key}${equals}${current}`;
  });

  // .env.local mein agar koi key missing ho to add kar dein
  for (const [key, value] of template.entries()) {
    if (!output.some((line) => line.trim().startsWith(`${key}=`))) {
      output.push(`${key}=${value}`);
    }
  }

  if (!output.some((line) => line.trim().startsWith("DEV_TENANT_SLUG="))) {
    output.push("DEV_TENANT_SLUG=demo");
  }

  // Template se aayi line mein bhi SESSION_SECRET placeholder ho sakta hai
  // (maslan purani root .env.local se shift karte waqt) — usko yahin generate kar dein.
  const secretLine = output.findIndex((line) => /^\s*SESSION_SECRET\s*=/.test(line));
  if (secretLine >= 0) {
    const value = output[secretLine].split("=").slice(1).join("=").trim();
    if (isPlaceholder(value)) {
      const prefix = output[secretLine].match(/^(\s*SESSION_SECRET\s*=\s*)/)[1];
      output[secretLine] = `${prefix}${randomBytes(36).toString("base64url")}`;
      if (!generated.includes("SESSION_SECRET")) generated.push("SESSION_SECRET");
    }
  }

  const finalText = output.join("\n").replace(/\n{3,}/g, "\n\n");
  await writeFile(TARGET, finalText, "utf8");

  const finalEnv = parseEnv(finalText);
  const missing = NEEDS_USER.filter((key) => isPlaceholder(finalEnv.get(key) ?? ""));

  log("");
  if (generated.includes("SESSION_SECRET")) {
    log("✓ SESSION_SECRET generate ho gaya (32+ characters).");
  }
  log(`✓ File tayyar: ${TARGET.replace(ROOT, ".").replace(/\\/g, "/")}`);

  if (missing.length > 0) {
    log("");
    log("Ab ye 3 values Supabase se paste karein (.env.local khol kar):");
    log("    Supabase dashboard → Settings → API");
    log("");
    for (const key of missing) {
      log(`  ${key}=`);
    }
    log("");
    log("  • NEXT_PUBLIC_SUPABASE_URL  → Project URL   (https://xxxx.supabase.co)");
    log("  • ..._ANON_KEY              → anon public key");
    log("  • SUPABASE_SERVICE_ROLE_KEY → service_role key (kisi ko na dein)");
  } else {
    log("✓ Supabase ki saari values mojood hain.");
  }

  log("");
  log("Database (ek dafa): Supabase → SQL Editor mein supabase/migrations/ ki files tarteeb se chalayein");
  log("  0001_foundation.sql … 0014_expenses.sql (total 14 files)");
  log("");
  log("Phir:");
  log("  npm run doctor      # sab kuch check karein");
  log("  npm run dev         # http://localhost:3000/pin  → PIN 1234");
  log("");
}

main().catch((error) => {
  log(`✗ Setup fail ho gaya: ${error.message}`);
  process.exit(1);
});

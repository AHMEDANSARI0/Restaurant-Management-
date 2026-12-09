#!/usr/bin/env node
/**
 * Phase 59 — backup ka asli proof (verify, restore nahi).
 *
 * `scripts/backup.mjs` backup banata hai aur `manifest.json` (har table ki rows +
 * sha256) likhta hai — magar kabhi **check nahi kiya jata ke file wapas padhi ja
 * sakti hai**. Ye script wohi karta hai, bina DB ke:
 *
 *   node scripts/backup-verify.mjs                       # ./backups ki latest
 *   node scripts/backup-verify.mjs --dir backups/xyz
 *   node scripts/backup-verify.mjs --dir backups/xyz --json
 *
 * Kya check hota hai:
 *   1. `manifest.json` mojood aur padha ja sakta hai.
 *   2. Har table ki `.json` file mojood hai.
 *   3. File ka sha256 manifest se **milta** hai (json stringify wahi tarteeb).
 *   4. Row counts manifest se milte hain.
 *   5. Redacted columns (pin_hash wagaira) backup mein nahi hain.
 *   6. Zaroori tables (tenants, branches, menu_items, orders) backup mein hain.
 *
 * Asli restore **owner ki machine par** hota hai (docs/RESTORE.md) — ye script
 * sirf itna pakka karta hai ke restore ke waqt file tooti hui na nikle.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const dirArg = args[args.indexOf("--dir") + 1];

export const REQUIRED_TABLES = ["tenants", "branches", "menu_items", "orders"];
export const SENSITIVE = ["pin_hash", "secret", "password", "token"];

export function latestBackup(root) {
  const base = join(root, "backups");
  if (!existsSync(base)) return null;
  const dirs = readdirSync(base)
    .map((name) => join(base, name))
    .filter((path) => statSync(path).isDirectory())
    .sort();
  return dirs.at(-1) ?? null;
}

/**
 * Ek backup folder ko verify karta hai (DB ke baghair) — tests aur CLI dono isi ko
 * chalate hain, is liye jo CLI batata hai wohi test batata hai.
 *
 * @returns {{ dir: string, verified: number, rows: number, problems: string[], notes: string[] }}
 */
export function verifyBackupDir(dir) {
  const problems = [];
  const notes = [];

  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) {
    problems.push("manifest.json ghayab — backup adhoora hai");
  }

  let manifest = null;
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      problems.push(`manifest.json padha nahi ja saka: ${error.message}`);
    }
  }

  const tables = manifest?.tables ?? {};
  const tableNames = Object.keys(tables);

  if (tableNames.length === 0 && manifest) problems.push("manifest mein koi table nahi");

  for (const rel of REQUIRED_TABLES) {
    if (!tableNames.includes(rel)) problems.push(`zaroori table backup mein nahi: ${rel}`);
  }

  let verified = 0;
  let rows = 0;

  for (const [table, meta] of Object.entries(tables)) {
    const filePath = join(dir, `${table}.json`);
    if (!existsSync(filePath)) {
      problems.push(`${table}.json ghayab`);
      continue;
    }

    let parsed;
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8"));
    } catch (error) {
      problems.push(`${table}.json padha nahi ja saka: ${error.message}`);
      continue;
    }

    if (!Array.isArray(parsed)) {
      problems.push(`${table}.json array nahi hai`);
      continue;
    }

    // backup.mjs: sha256(JSON.stringify(rows)) — isi tarteeb se dobara hisaab
    const digest = createHash("sha256").update(JSON.stringify(parsed)).digest("hex");
    if (meta?.sha256 && digest !== meta.sha256) {
      problems.push(`${table}.json ka sha256 manifest se nahi milta (file badal gayi hai)`);
    }
    if (typeof meta?.rows === "number" && meta.rows !== parsed.length) {
      problems.push(`${table}: manifest ${meta.rows} rows kehta hai, file mein ${parsed.length}`);
    }

    // sensitive columns (jo redact hone chahiye)
    for (const row of parsed.slice(0, 50)) {
      for (const column of Object.keys(row ?? {})) {
        if (SENSITIVE.some((needle) => column.toLowerCase().includes(needle))) {
          if (row[column] !== null && row[column] !== undefined && row[column] !== "") {
            problems.push(`${table}.${column} backup mein plain hai (redact hona chahiye tha)`);
          }
        }
      }
    }

    verified += 1;
    rows += parsed.length;
  }

  notes.push(`folder: ${dir}`);
  notes.push(`tables: ${verified}/${tableNames.length} verified · rows: ${rows}`);
  if (manifest?.createdAt) notes.push(`banaya gaya: ${manifest.createdAt}`);
  if (manifest?.tenant) notes.push(`tenant: ${manifest.tenant}`);
  notes.push("restore ka tareeqa: docs/RESTORE.md (asli restore owner ki machine par)");

  if (asJson) {
    console.log(JSON.stringify({ dir, verified, rows, problems, notes }, null, 2));
  } else {
    console.log("\n  backup verify\n");
    for (const note of notes) console.log(`  · ${note}`);
    console.log("");
    if (problems.length === 0) {
      console.log("  SAB THEEK — backup padha ja sakta hai, checksums milte hain.\n");
    } else {
      console.log(`  ${problems.length} masle:`);
      for (const problem of problems) console.log(`    • ${problem}`);
      console.log("");
    }
  }


  return { dir, verified, rows, problems, notes };
}

function main() {
  const root = process.cwd();
  const dir = dirArg ? resolve(dirArg) : latestBackup(root);

  if (!dir) {
    console.error("  koi backup folder nahi mila — pehle `npm run backup` chalayein (ya --dir dein).");
    process.exit(1);
  }
  if (!existsSync(dir)) {
    console.error(`  folder nahi mila: ${dir}`);
    process.exit(1);
  }

  const result = verifyBackupDir(dir);

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("\n  backup verify\n");
    for (const note of result.notes) console.log(`  · ${note}`);
    console.log("");
    if (result.problems.length === 0) {
      console.log("  SAB THEEK — backup padha ja sakta hai, checksums milte hain.\n");
    } else {
      console.log(`  ${result.problems.length} masle:`);
      for (const problem of result.problems) console.log(`    • ${problem}`);
      console.log("");
    }
  }

  process.exit(result.problems.length === 0 ? 0 : 1);
}

// Sirf CLI se chalne par (import karne par kuch nahi hota) — vitest ka argv[1] bhi
// script jaisa ho sakta hai, is liye poora path match karte hain.
const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}

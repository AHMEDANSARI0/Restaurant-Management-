import fs from "node:fs";
import path from "node:path";

/**
 * Phase 25 — migrations ka ek hi source (tests ke liye).
 *
 * `supabase/all-migrations.sql` sirf `npm run sql:all` se banta hai aur git mein
 * nahi hota (generated file hai). Is liye tests us ke mojood hone par depend nahi
 * karte: file mile to wahin se, warna migration files khud jorh lete hain.
 * Isi tarah Windows par bhi test fail nahi hota.
 */

const ROOT = path.resolve(__dirname, "../..");
const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations");

/** `scripts/combine-migrations.mjs` ki ORDER — tarteeb wahi jo app maanta hai. */
export function migrationOrder(): string[] {
  const script = fs.readFileSync(path.join(ROOT, "scripts", "combine-migrations.mjs"), "utf8");
  const names: string[] = [];
  for (const match of script.matchAll(/"(\d{3,4}_[a-z0-9_]+\.sql)"/g)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export function migrationPath(name: string): string {
  return path.join(MIGRATIONS_DIR, name);
}

export function migrationExists(name: string): boolean {
  return fs.existsSync(migrationPath(name));
}

/** Disk par mojood saari migrations (koi ORDER se reh gaya ho to bhi pata chale). */
export function migrationsOnDisk(): string[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
}

/** Saari migrations ka text — generated file ho to wahi, warna files se. */
export function combinedMigrations(): string {
  const generated = path.join(ROOT, "supabase", "all-migrations.sql");

  // Phase 29: generated file purani ho sakti hai (nayi migration ke baad). Us surat
  // mein us par bharosa nahi — files se jor dete hain.
  if (fs.existsSync(generated)) {
    const text = fs.readFileSync(generated, "utf8");
    const stale = migrationOrder().some((name) => !text.includes(name));
    if (!stale) return text;
  }

  return migrationOrder()
    .map((name) => {
      const file = migrationPath(name);
      const body = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      return `-- ${name}\n${body}`;
    })
    .join("\n");
}

export const REPO_ROOT = ROOT;

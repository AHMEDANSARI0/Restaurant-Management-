import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { combinedMigrations, migrationOrder, migrationsOnDisk } from "./combined";

/**
 * Phase 25 — "meri copy adhoori to nahi?"
 *
 * Windows par do cheezein test tor rahi thin:
 *   1. `supabase/all-migrations.sql` git mein nahi hota (generated file) — us par
 *      depend karna ghalat tha. Ab test files se khud jorh leta hai.
 *   2. ek source file missing thi (`lib/notifications/phone.ts`) — test ka import
 *      hi fail ho gaya. Ab ye test har local import check karta hai.
 *
 * Yani: file ghayab ho to `npm test` saaf batata hai kaunsi, na ke vitest ka
 * "Cannot find module" wala dher.
 */

const ROOT = path.resolve(__dirname, "../..");
const WEB = path.join(ROOT, "apps", "web");

const EXTENSIONS = [".ts", ".tsx", ".mjs", ".js", ".jsx", ".json", ".d.ts"];
const INDEX_FILES = ["/index.ts", "/index.tsx", "/index.js", "/index.mjs"];
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".phase-backup", "dist", "build", "out", "coverage"]);

function walk(dir: string, files: string[] = []): string[] {
  if (!fs.existsSync(dir)) return files;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, files);
    } else if (/\.(ts|tsx|mjs|cjs|js|jsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

function importsOf(text: string): string[] {
  const found = new Set<string>();
  const patterns = [/(?:from|import)\s+["']([^"']+)["']/g, /import\(\s*["']([^"']+)["']\s*\)/g];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

function resolvesToFile(base: string): boolean {
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return true;
  for (const extension of EXTENSIONS) {
    if (fs.existsSync(base + extension)) return true;
  }
  if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
    for (const index of INDEX_FILES) {
      if (fs.existsSync(base + index)) return true;
    }
    if (fs.existsSync(path.join(base, "package.json"))) return true;
  }
  return false;
}

function resolveSpec(fromFile: string, spec: string): string {
  if (spec.startsWith("@/")) return path.join(WEB, spec.slice(2));
  return path.resolve(path.dirname(fromFile), spec);
}

describe("copy poori hai — har local import ki file mojood hai", () => {
  const files = [
    ...walk(path.join(ROOT, "apps", "web")),
    ...walk(path.join(ROOT, "tests")),
    ...walk(path.join(ROOT, "packages")),
    ...walk(path.join(ROOT, "scripts")),
  ];

  it("koi file ghayab nahi (jaisa Windows par phone.ts ghayab thi)", () => {
    const missing: string[] = [];

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const spec of importsOf(text)) {
        const isLocal = spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("@/");
        if (!isLocal) continue;
        if (!resolvesToFile(resolveSpec(file, spec))) {
          missing.push(`${path.relative(ROOT, file)} → ${spec}`);
        }
      }
    }

    expect(missing, `ye files missing hain: ${missing.join(" | ")}`).toEqual([]);
  });

  it("notifications ka phone helper mojood hai (jis par 5 files chalti hain)", () => {
    expect(fs.existsSync(path.join(WEB, "lib/notifications/phone.ts"))).toBe(true);
  });
});

describe("migrations", () => {
  it("scripts/combine-migrations.mjs ki list aur disk dono milte hain", () => {
    const order = migrationOrder();
    const onDisk = migrationsOnDisk();

    expect(order.length).toBeGreaterThanOrEqual(19);
    expect(order).toContain("0018_tables.sql");
    expect(order).toContain("0019_tables_service.sql");

    const missingFromDisk = order.filter((name) => !onDisk.includes(name));
    expect(missingFromDisk, `ye migrations disk par nahi: ${missingFromDisk.join(", ")}`).toEqual([]);
  });

  it("migrations ki tarteeb 0001 se shuru hoti hai", () => {
    const order = migrationOrder();
    expect(order[0]).toBe("0001_foundation.sql");
    expect(order).toEqual([...order].sort());
  });

  it("combined SQL har migration ka content rakhta hai — generated file ke baghair bhi", () => {
    // `supabase/all-migrations.sql` git mein nahi hota; helper files se jor deta hai
    const combined = combinedMigrations();
    for (const name of migrationOrder()) {
      expect(combined, name).toContain(name);
    }
    expect(combined).toContain("create table if not exists public.dining_tables");
    expect(combined).toContain("public.move_table_orders");
  });
});

describe("expected files ki list (manifest)", () => {
  const manifestPath = path.join(ROOT, "scripts", "expected-files.json");

  it("manifest mojood hai aur poora hai", () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { files: string[] };
    expect(manifest.files.length).toBeGreaterThan(250);
    // notifications ka poora module list mein ho (Windows par yehi ghayab hua tha)
    for (const name of ["phone", "templates", "providers", "settings", "queue", "send", "events"]) {
      expect(manifest.files, name).toContain(`apps/web/lib/notifications/${name}.ts`);
    }
  });

  it("list ki har file disk par mojood hai", () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { files: string[] };
    const missing = manifest.files.filter((relative) => !fs.existsSync(path.join(ROOT, relative)));
    expect(missing, `missing: ${missing.join(", ")}`).toEqual([]);
  });

  it("manifest banane ki command mojood hai", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.manifest).toContain("scripts/make-manifest.mjs");
  });

  it("verify shaamil files ki list bhi check karta hai", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/verify-install.mjs"), "utf8");
    expect(script).toContain("expected-files.json");
    expect(script).toContain("manifest.missing");
  });
});

describe("verify script", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  it("npm run verify poora gate chalata hai (Phase 59)", () => {
    // Phase 59 se `verify` = ek command, poora gate. Purana 4-check script
    // `verify:install` par chala gaya (wo bhi mojood rehta hai, docs ke liye).
    expect(pkg.scripts.verify).toContain("scripts/verify-all.mjs");
    expect(pkg.scripts["verify:install"]).toContain("scripts/verify-install.mjs");
    expect(fs.existsSync(path.join(ROOT, "scripts/verify-all.mjs"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "scripts/verify-install.mjs"))).toBe(true);
  });

  it("verify:install sirf padhta hai — kuch likhta ya delete karta nahi", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/verify-install.mjs"), "utf8");
    expect(script).not.toMatch(/writeFileSync|unlinkSync|rmSync|renameSync/);
  });

  it("security SQL run mein saari migrations shamil hain", () => {
    const sql = pkg.scripts["test:security:sql"] ?? "";
    for (const name of ["0016_notifications.sql", "0017_campaigns.sql", "0018_tables.sql", "0019_tables_service.sql"]) {
      expect(sql, name).toContain(`supabase/migrations/${name}`);
    }
  });
});

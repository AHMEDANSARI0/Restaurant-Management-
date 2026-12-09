#!/usr/bin/env node
/**
 * Phase 59 — `npm run verify` (ek command, poora gate).
 *
 * Pehle `verify` sirf files/migrations dekhta tha. Ab ye **wohi checks chalata hai
 * jo release se pehle lazmi hain**, ek tarteeb mein, aur aakhir mein ek saaf table
 * deta hai. Koi check fail ho to exit code 1 — CI isi par bharosa kar sakti hai.
 *
 *   npm run verify                 # poora gate (tests ke saath)
 *   npm run verify -- --quick      # tests/audit chhor dein (1–2 minute)
 *   npm run verify -- --quiet      # sirf natija
 *   npm run verify -- --no-sql     # SQL file dobara na banayein
 *
 * Ye script kuch **likhta** hai: `supabase/all-migrations.sql` (sql:all ke zariye)
 * aur audit docs — dono generated artifacts hain, hashes ka hissa nahi.
 */
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const QUICK = args.includes("--quick");
const QUIET = args.includes("--quiet");
const NO_SQL = args.includes("--no-sql");

function run(command, options = {}) {
  const started = Date.now();
  try {
    const output = execSync(command, {
      cwd: options.cwd ?? ROOT,
      stdio: options.capture ? "pipe" : "pipe",
      encoding: "utf8",
      timeout: options.timeout ?? 20 * 60_000,
      env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
    });
    return { ok: true, ms: Date.now() - started, output: output ?? "" };
  } catch (error) {
    const output = `${error.stdout ?? ""}\n${error.stderr ?? ""}`;
    return { ok: false, ms: Date.now() - started, output };
  }
}

const steps = [];
function step(name, command, options = {}) {
  steps.push({ name, command, ...options });
}

// ---- 1. file/migration/env verify (Phase 25 ka script) ----
step("files + migrations + env", "node scripts/verify-install.mjs --quiet");

// ---- 2. supabase/all-migrations.sql up to date ----
if (!NO_SQL) step("all-migrations.sql", "node scripts/combine-migrations.mjs");

// ---- 3. TypeScript ----
step("typescript", "npx tsc --noEmit", { cwd: join(ROOT, "apps/web") });

// ---- 4. ESLint ----
step("eslint", "npx eslint . --max-warnings=0", { cwd: join(ROOT, "apps/web") });

// ---- 5. Service-role allowlist ----
step("service-role allowlist", "node scripts/check-service-role.mjs");

// ---- 6. Hash drift ----
step("file hashes (drift)", "node scripts/check-drift.mjs");

if (!QUICK) {
  // ---- 7. Unit tests ----
  step("unit tests", "npx vitest run", { cwd: join(ROOT, "apps/web"), timeout: 30 * 60_000 });

  // ---- 8. UI audits (dead UI + surfaces) ----
  step("dead UI", "node scripts/audit-ui.mjs");
  step("surfaces", "node scripts/audit-surfaces.mjs");
}

// ---- 9. zaroori files jo release ke liye lazmi hain ----
const REQUIRED = [
  "docs/DEPLOY.md",
  "docs/RUNBOOK.md",
  "docs/LIMITS.md",
  "docs/RESTORE.md",
  "deploy/docker-compose.yml",
  "supabase/all-migrations.sql",
  "apps/web/app/api/invoices/[orderId]/route.ts",
  "tests/e2e/smoke.spec.ts",
];
const missing = REQUIRED.filter((rel) => !existsSync(join(ROOT, rel)));

console.log(`\n  verify${QUICK ? " (quick)" : ""} — ${ROOT}\n`);

const results = [];
for (const item of steps) {
  if (!QUIET) process.stdout.write(`  … ${item.name}\r`);
  const result = run(item.command, { cwd: item.cwd });
  results.push({ name: item.name, ...result });
  const status = result.ok ? "OK  " : "FAIL";
  const seconds = (result.ms / 1000).toFixed(1).padStart(6);
  console.log(`  ${status} ${item.name.padEnd(24)} ${seconds}s`);
  if (!result.ok) {
    const tail = result.output.trim().split("\n").slice(-25).join("\n");
    if (tail) console.log(tail.replace(/^/gm, "       │ "));
  }
}

const releaseFiles = missing.length === 0;
console.log(`  ${releaseFiles ? "OK  " : "FAIL"} ${"release files".padEnd(24)} ${String(missing.length).padStart(5)} missing`);
for (const rel of missing) console.log(`       │ ${rel}`);

const failed = results.filter((result) => !result.ok).length + (releaseFiles ? 0 : 1);
const totalSeconds = (results.reduce((sum, result) => sum + result.ms, 0) / 1000).toFixed(0);

console.log(
  `\n  ${failed === 0 ? "SAB THEEK" : `${failed} FAIL`} — ${results.length} checks, ${totalSeconds}s${QUICK ? " (quick: tests/audit nahi)" : ""}\n`,
);

if (failed > 0) {
  console.log("  Fail hone par: us check ka output upar dekhein, phir dobara chalayein.\n");
  process.exit(1);
}

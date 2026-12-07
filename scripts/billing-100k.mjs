#!/usr/bin/env node
// Phase 50 (M1) — billing ke bade proofs: 100,000 random carts + 100,000 oracle comparisons.
// Windows aur Linux dono par chalta hai (env variable shell ko nahi chahiye).
//
//   node scripts/billing-100k.mjs            (100,000)
//   node scripts/billing-100k.mjs 1000000    (nightly)
import { spawnSync } from "node:child_process";

const runs = process.argv[2] ?? "100000";
if (!/^\d+$/.test(runs)) {
  console.error("runs ek number hona chahiye, masalan: node scripts/billing-100k.mjs 100000");
  process.exit(1);
}

const env = { ...process.env, BILLING_PROP_RUNS: runs, BILLING_ORACLE_RUNS: runs };

console.log(`billing proofs: ${runs} random carts + ${runs} oracle comparisons\n`);

const result = spawnSync(
  "npx",
  ["vitest", "run", "tests/unit/billing-v2.property.test.ts", "tests/unit/billing-v2.oracle.test.ts", "--root", "apps/web"],
  { stdio: "inherit", env, shell: process.platform === "win32" },
);

process.exit(result.status ?? 1);

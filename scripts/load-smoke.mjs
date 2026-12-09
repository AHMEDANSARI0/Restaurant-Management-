#!/usr/bin/env node
/**
 * Phase 59 — load smoke: 100 orders/min bar.
 *
 * Ye **benchmark nahi, smoke** hai: chalti hui app par asli orders daal kar
 * dekhta hai ke 100 orders/minute par system girta to nahi, aur latency kitni
 * rehti hai. Asli load test (`npm run load:test`) 1,000+ orders ke liye hai.
 *
 *   node scripts/load-smoke.mjs                      # sirf hisaab (kuch nahi bhejta)
 *   node scripts/load-smoke.mjs --run                # asli orders (DANGER: asli data)
 *   node scripts/load-smoke.mjs --run --rate 100 --minutes 2 --base http://localhost:3000
 *   node scripts/load-smoke.mjs --run --tenant demo --pin 1234
 *
 * `--run` ke liye PIN session cookie chahiye: script khud `/api/auth/pin` se login
 * karta hai (tenant + PIN), phir orders bhejta hai. Sab orders `isTraining: true`
 * hote hain — reports aur cash se bahar (Phase 52/55), is liye asli din ka hisaab
 * ganda nahi hota. Phir bhi: apni test branch par chalayein.
 *
 * Bar (fail criteria):
 *   - p95 latency < 1,500 ms
 *   - error rate < 1%
 *   - koi 5xx na ho
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const RUN = args.includes("--run");
const has = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const next = args[index + 1];
  return next && !next.startsWith("--") ? next : fallback;
};

const BASE = value("base", process.env.BASE_URL ?? "http://localhost:3000");
const TENANT = value("tenant", process.env.DEV_TENANT_SLUG ?? "demo");
const PIN = value("pin", process.env.E2E_PIN ?? "1234");
const RATE = Number(value("rate", "100")); // orders per minute
const MINUTES = Number(value("minutes", "1"));
const CONCURRENCY = Number(value("concurrency", "8"));

const total = Math.max(1, Math.round(RATE * MINUTES));
const p95Bar = 1500;
const errorBar = 0.01;

/** Percentile (nearest-rank) — test mein bhi use hota hai. */
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index];
}

/** Har order: 1 line, cash payment ke baghair (POS order route), training mode. */
export function orderBody(seq, itemId = process.env.SMOKE_ITEM_ID ?? "") {
  const clientOrderId = crypto.randomUUID();
  return {
    clientOrderId,
    idempotencyKey: `smoke-${Date.now()}-${seq}-${clientOrderId}`,
    orderType: "takeaway",
    isTraining: true,
    notes: "load smoke",
    lines: [
      {
        lineId: crypto.randomUUID(),
        itemId,
        quantityMilli: 1000,
        modifiers: [],
        course: 1,
      },
    ],
  };
}

/**
 * Bar ka faisla (pure) — latency + error ginti se pass/fail.
 * Bar: p95 < 1500 ms, error rate < 1%, koi 5xx nahi.
 */
export function evaluateRun({ latencies, errors, serverErrors }) {
  const sorted = latencies.slice().sort((a, b) => a - b);
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const max = Math.max(...latencies, 0);
  const errorRate = errors / Math.max(1, latencies.length);
  const fails = [];
  if (p95 >= p95Bar) fails.push(`p95 ${p95} ms >= ${p95Bar} ms`);
  if (errorRate >= errorBar) fails.push(`error rate ${(errorRate * 100).toFixed(2)}% >= ${errorBar * 100}%`);
  if (serverErrors > 0) fails.push(`${serverErrors} server errors`);
  return { p50, p95, max, errorRate, pass: fails.length === 0, fails };
}

async function login() {
  const response = await fetch(`${BASE}/api/auth/pin`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-tenant": TENANT },
    body: JSON.stringify({ pin: PIN, tenant: TENANT }),
  });
  if (!response.ok) {
    console.error(`  login fail (${response.status}) — PIN/tenant check karein`);
    process.exit(1);
  }
  const cookie = response.headers.getSetCookie?.()?.join("; ") ?? response.headers.get("set-cookie") ?? "";
  return cookie;
}

async function main() {
  console.log(`\n  load smoke — ${BASE} · ${total} orders · ${RATE}/min · concurrency ${CONCURRENCY}\n`);

  if (!RUN) {
    console.log("  (dry run — kuch nahi bheja gaya)\n");
    console.log("  Asli run:  node scripts/load-smoke.mjs --run\n");
    console.log(`  Bar: p95 < ${p95Bar} ms · error rate < ${errorBar * 100}% · koi 5xx nahi\n`);
    return;
  }

  const cookie = await login();
  const latencies = [];
  let errors = 0;
  let serverErrors = 0;
  let sent = 0;

  const intervalMs = (60_000 / RATE) * CONCURRENCY;

  async function worker(workerId) {
    while (sent < total) {
      const seq = sent;
      sent += 1;
      const started = Date.now();
      try {
        const response = await fetch(`${BASE}/api/pos/orders`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie },
          body: JSON.stringify(orderBody(seq)),
        });
        if (response.status >= 500) serverErrors += 1;
        if (!response.ok) errors += 1;
      } catch {
        errors += 1;
      }
      latencies.push(Date.now() - started);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * intervalMs));
    }
    void workerId;
  }

  const workers = Array.from({ length: CONCURRENCY }, (_, index) => worker(index));
  await Promise.all(workers);

  const { p50, p95, max, errorRate, pass, fails } = evaluateRun({ latencies, errors, serverErrors });

  console.log(`  orders bheje     ${latencies.length}`);
  console.log(`  p50 / p95 / max  ${p50} ms / ${p95} ms / ${max} ms`);
  console.log(`  errors           ${errors} (${(errorRate * 100).toFixed(2)}%) · 5xx: ${serverErrors}`);
  console.log("");

  if (pass) {
    console.log(`  PASS — ${RATE} orders/min bar paar\n`);
    return;
  }

  console.log("  FAIL:");
  for (const fail of fails) console.log(`    • ${fail}`);
  console.log("");
  process.exit(1);
}

void has;

// Sirf CLI se chalne par — import karne par kuch nahi hota (tests ke liye).
const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}

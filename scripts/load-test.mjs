#!/usr/bin/env node
/**
 * Phase 21 — halka load test (koi dependency nahi).
 *
 *   node scripts/load-test.mjs --base http://localhost:3000 --path /api/health
 *   node scripts/load-test.mjs --base https://demo.example.com \
 *        --path /api/health --path /m/demo --concurrency 20 --seconds 30
 *
 * Ye "kitna tez hai" ka jawab deta hai (p50/p95/p99, RPS, error rate) aur
 * THRESHOLDS se compare karta hai. Threshold fail ho to exit code 1 (CI ke liye).
 */

import { judge, summarize, THRESHOLDS } from "./load-stats.mjs";

function parseArgs(argv) {
  const args = { base: "http://localhost:3000", paths: [], concurrency: 10, seconds: 15 };
  for (let index = 2; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--base") args.base = argv[(index += 1)];
    else if (key === "--path") args.paths.push(argv[(index += 1)]);
    else if (key === "--concurrency") args.concurrency = Number(argv[(index += 1)]);
    else if (key === "--seconds") args.seconds = Number(argv[(index += 1)]);
  }
  if (args.paths.length === 0) args.paths = ["/api/health"];
  return args;
}

async function one(base, path) {
  const started = performance.now();
  try {
    const response = await fetch(new URL(path, base), { redirect: "manual" });
    await response.arrayBuffer();
    return { ok: response.status < 500, status: response.status, ms: performance.now() - started };
  } catch {
    return { ok: false, status: 0, ms: performance.now() - started };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const deadline = Date.now() + args.seconds * 1000;
  const samples = [];
  const started = Date.now();

  process.stdout.write(`→ ${args.base} · ${args.paths.join(", ")} · ${args.concurrency} parallel · ${args.seconds}s\n`);

  async function worker() {
    while (Date.now() < deadline) {
      for (const path of args.paths) samples.push(await one(args.base, path));
    }
  }

  await Promise.all(Array.from({ length: args.concurrency }, worker));

  const summary = summarize(samples, { windowMs: Date.now() - started });
  process.stdout.write(
    [
      `requests ${summary.total} (${summary.ok} ok, ${summary.failed} fail)`,
      `rps      ${summary.rps.toFixed(1)}`,
      `p50      ${summary.p50.toFixed(0)} ms`,
      `p95      ${summary.p95.toFixed(0)} ms`,
      `p99      ${summary.p99.toFixed(0)} ms`,
      `threshold p95 ≤ ${THRESHOLDS.p95Ms} ms, errors ≤ ${THRESHOLDS.errorRate * 100}%`,
    ].join("\n") + "\n",
  );

  const verdict = judge(summary);
  if (!verdict.pass) {
    process.stdout.write(`✗ FAIL: ${verdict.problems.join(" · ")}\n`);
    process.exit(1);
  }
  process.stdout.write("✓ PASS\n");
}

await main();

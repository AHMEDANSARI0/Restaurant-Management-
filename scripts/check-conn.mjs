#!/usr/bin/env node
/**
 * check-conn.mjs — Supabase connection ka saaf check (read only)
 *
 * Chalane ka tarika (project root se, jahan package.json hai):
 *     node check-conn.mjs
 *
 * Ye file apps/web/.env.local padhta hai, Supabase se baat karta hai aur
 * batata hai: connection theek hai ya nahi, aur kaunsi migration chali hai.
 * Kuch bhi change nahi karta.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const CANDIDATES = [
  join(process.cwd(), "apps", "web", ".env.local"),
  join(process.cwd(), ".env.local"),
];

// Har migration ka "marker" table — is se pata chalta hai kaunsi file chali hai.
// Ek migration ke kai tables ho sakte hain (sab hona zaroori hain).
const MIGRATIONS = [
  ["0001_foundation.sql", ["tenants", "profiles", "branches"]],
  ["0003_menu_tax.sql", ["menu_items"]],
  ["0004_orders.sql", ["orders", "order_items"]],
  ["0006_kds.sql", ["order_status_events"]],
  ["0007_payments.sql", ["order_payments", "cash_shifts"]],
  ["0008_refunds_reports.sql", ["refunds"]],
  ["0009_discounts.sql", ["discounts"]],
  ["0010_public_ordering.sql", ["public_order_attempts"]],
  ["0011_inventory.sql", ["stock_movements", "ingredient_stock"]],
  ["0012_crm.sql", ["customers", "loyalty_ledger"]],
  ["0013_imports.sql", ["import_batches"]],
  ["0014_expenses.sql", ["expenses"]],
  ["0015_branches.sql", ["branch_members"]],
  ["0016_notifications.sql", ["notification_settings", "notifications"]],
  ["0017_campaigns.sql", ["campaigns", "campaign_recipients"]],
];

function log(message = "") {
  process.stdout.write(`${message}\n`);
}

function mask(value) {
  if (!value) return "(khaali)";
  if (value.length <= 14) return `${value.slice(0, 4)}…`;
  return `${value.slice(0, 8)}…${value.slice(-4)} (${value.length} chars)`;
}

async function loadEnv() {
  for (const path of CANDIDATES) {
    if (!existsSync(path)) continue;
    const text = await readFile(path, "utf8");
    const env = {};
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (match) env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
    return { path, env };
  }
  return null;
}

async function probe(base, key, table) {
  try {
    const response = await fetch(`${base}/rest/v1/${table}?select=id&limit=1`, {
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        prefer: "count=exact",
      },
    });
    if (response.ok) {
      const range = response.headers.get("content-range") ?? "";
      const total = range.includes("/") ? range.split("/").pop() : "?";
      return { ok: true, total };
    }
    const body = await response.text().catch(() => "");
    return { ok: false, status: response.status, body: body.slice(0, 200) };
  } catch (error) {
    return { ok: false, network: error instanceof Error ? error.message : "network error" };
  }
}

async function main() {
  log("");
  log("Supabase connection check");
  log("=========================");
  log("");

  const loaded = await loadEnv();
  if (!loaded) {
    log("✗ apps/web/.env.local nahi mili.");
    log("  Hal: `npm run setup` (ya manually apps/web/.env.local banayein).");
    process.exit(1);
  }

  const { env } = loaded;
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

  const shownUrl = url.replace(/\/\/([^@/]+)@/, "//***:***@");
  log(`File      : ${loaded.path.replace(process.cwd(), ".").replace(/\\/g, "/")}`);
  log(`URL       : ${shownUrl || "(khaali)"}`);
  log(`SERVICE   : ${mask(key)}`);
  log(`ANON      : ${mask(anon)}`);
  log("");

  const problems = [];
  // Local proxy / mock endpoint (sirf testing ke liye) — Supabase URL wali sakhti yahan nahi
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/i.test(url);
  if (!url) problems.push("NEXT_PUBLIC_SUPABASE_URL khaali hai");
  if (!key) problems.push("SUPABASE_SERVICE_ROLE_KEY khaali hai");
  if (isLocal) {
    log("! Local endpoint par test ho raha hai (Supabase project URL nahi).");
    log("");
  } else if (url && /^postgres(ql)?:\/\//i.test(url)) {
    problems.push("Yahan DATABASE connection string hai — ye app REST API use karti hai, Project URL chahiye:");
    problems.push("    NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co   (Supabase → Settings → API → Project URL)");
  } else if (url && !/^https:\/\//.test(url)) {
    problems.push("URL https:// se shuru hona chahiye (Settings → API → Project URL)");
  } else if (url && !/\.supabase\.co/i.test(url)) {
    problems.push("URL mein .supabase.co hona chahiye — Settings → API se Project URL copy karein");
  }
  if (url && /your-project|xxxx/i.test(url)) problems.push("URL mein placeholder hai — asli project URL daalein");
  if (key && !key.startsWith("eyJ") && !key.startsWith("sb_")) {
    problems.push("SERVICE key ajeeb lagti hai (Supabase keys `eyJ…` ya `sb_…` hoti hain)");
  }
  if (problems.length > 0) {
    for (const problem of problems) log(`${problem.startsWith("    ") ? problem : `✗ ${problem}`}`);
    log("");
    process.exit(1);
  }

  if (!loaded.path.includes(`${"apps"}`)) {
    log("! File root mein hai — Next sirf apps/web/.env.local padhta hai.");
    log("  Hal: move .env.local apps\\web\\.env.local");
    log("");
  }

  const first = await probe(url, key, "tenants");

  if (first.network) {
    log(`✗ Server tak nahi pohnch saka: ${first.network}`);
    log("");
    log("  Wajah aam tor par:");
    log("  • internet nahi / firewall");
    log("  • project URL galat");
    log("  • Supabase free project PAUSED hai → dashboard → Restore/Restart");
    process.exit(1);
  }

  const code = (() => {
    try {
      return JSON.parse(first.body ?? "{}").code ?? "";
    } catch {
      return "";
    }
  })();
  const compact = (first.body ?? "").replace(/\s+/g, " ").slice(0, 160);

  if (first.status === 403 && (code === "42501" || /GRANT .* ON public\./i.test(compact))) {
    log("✗ Connection theek, key theek — bas PRIVILEGES missing hain (code 42501).");
    log("  Matlab tables mojood hain, magar anon/authenticated/service_role ko access nahi mila.");
    log("");
    log("  Hal: Supabase → SQL Editor → `supabase/grants.sql` ka poora content paste karein → Run");
    log("       (file bohot choti hai — sirf GRANT statements, data ko chhooti nahi)");
    log("");
    log(`  Server ne kaha: ${compact}`);
    process.exit(1);
  }

  if (first.status === 401 || first.status === 403) {
    log(`✗ Connection bana, magar key reject hui (HTTP ${first.status}).`);
    log("  Supabase → Settings → API → 'service_role' secret dobara copy karein (anon nahi).");
    log(`  Server ne kaha: ${compact}`);
    process.exit(1);
  }

  if (!first.ok) {
    log(`! HTTP ${first.status} — connection to hai, magar 'tenants' table nahi mili.`);
    log("  Matlab migrations chalani hain: supabase/migrations/0001_foundation.sql se shuru karein.");
    log(`  Server ne kaha: ${first.body.replace(/\s+/g, " ").slice(0, 140)}`);
    log("");
  } else {
    log(`✓ Connected — URL aur key dono theek hain.`);
    log("");
  }

  log("Migrations ka jaiza (tarteeb se):");
  log("");

  const missing = [];
  const cache = new Map([["tenants", first]]);

  for (const [migration, tables] of MIGRATIONS) {
    const absent = [];

    for (const table of tables) {
      let result = cache.get(table);
      if (!result) {
        result = await probe(url, key, table);
        cache.set(table, result);
      }
      if (!result.ok) absent.push({ table, result });
    }

    if (absent.length === 0) {
      log(`  ✓ ${migration}`);
      continue;
    }

    missing.push(migration);
    const detail = absent
      .map(({ table, result }) => {
        if (result.network) return `${table}: network error (${result.network})`;
        if (result.status === 403) return `${table}: privileges missing (HTTP 403) → supabase/grants.sql`;
        return `${table}: missing (HTTP ${result.status})`;
      })
      .join(" · ");
    log(`  ✗ ${migration}`);
    log(`      ${detail}`);
  }

  log("");
  log("-------------------------");

  if (missing.length === 0) {
    log("✓ Sab migrations chali hui hain — database tayyar hai.");
    log("");
    return;
  }

  const first_missing = missing[0];
  log(`! ${missing.length} migration(s) baqi hain.`);
  log("");
  log(`Agla qadam (is tarteeb se chalayein):`);
  for (const migration of missing) {
    log(`    supabase/migrations/${migration}`);
  }
  log("");
  log("Sabse aasan tareeqa (khali database): supabase/all-migrations.sql — ek hi file, poora schema.");
  log(`Abhi ke liye sirf ye chalayein: supabase/migrations/${first_missing}`);
  log("(Supabase → SQL Editor → file ka content paste → Run)");
  log("");
}

main().catch((error) => {
  log(`✗ Check fail ho gaya: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

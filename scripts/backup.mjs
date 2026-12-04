#!/usr/bin/env node
/**
 * Phase 21 — backup script (Supabase se poora tenant data JSON mein).
 *
 *   node scripts/backup.mjs                # sab tables
 *   node scripts/backup.mjs --tenant demo  # sirf ek tenant
 *   node scripts/backup.mjs --out ./backups
 *
 * Kyun: Supabase ka apna backup paid plans mein hai. Ye script free plan par bhi
 * owner ko uske apne data ki copy deta hai — aur restore ka rasta docs/RESTORE.md
 * mein likha hai. Ye script sirf PADHTA hai, kuch delete/update nahi karta.
 */

import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Har table, us ka tenant column (jo tables global hain unka null). */
export const TABLES = [
  { name: "tenants", tenantColumn: null },
  { name: "branches", tenantColumn: "tenant_id" },
  { name: "profiles", tenantColumn: "tenant_id", redact: ["pin_hash"] },
  { name: "menu_categories", tenantColumn: "tenant_id" },
  { name: "menu_items", tenantColumn: "tenant_id" },
  { name: "modifier_groups", tenantColumn: "tenant_id" },
  { name: "modifier_options", tenantColumn: "tenant_id" },
  { name: "ingredients", tenantColumn: "tenant_id" },
  { name: "recipes", tenantColumn: "tenant_id" },
  { name: "suppliers", tenantColumn: "tenant_id" },
  { name: "stock_movements", tenantColumn: "tenant_id" },
  { name: "orders", tenantColumn: "tenant_id" },
  { name: "order_items", tenantColumn: "tenant_id" },
  { name: "payments", tenantColumn: "tenant_id" },
  { name: "refunds", tenantColumn: "tenant_id" },
  { name: "cash_shifts", tenantColumn: "tenant_id" },
  { name: "day_reports", tenantColumn: "tenant_id" },
  { name: "customers", tenantColumn: "tenant_id" },
  { name: "loyalty_ledger", tenantColumn: "tenant_id" },
  { name: "discounts", tenantColumn: "tenant_id" },
  { name: "expenses", tenantColumn: "tenant_id" },
  { name: "campaigns", tenantColumn: "tenant_id" },
  { name: "notification_settings", tenantColumn: "tenant_id" },
  { name: "notifications_outbox", tenantColumn: "tenant_id" },
  { name: "audit_log", tenantColumn: "tenant_id", redact: ["ip", "user_agent"] },
];

const PAGE_SIZE = 1000;

function parseArgs(argv) {
  const args = { tenant: null, out: "backups" };
  for (let index = 2; index < argv.length; index += 1) {
    if (argv[index] === "--tenant") args.tenant = argv[index + 1];
    if (argv[index] === "--out") args.out = argv[index + 1];
  }
  return args;
}

/** apps/web/.env.local se sirf zaroori keys (dotenv ki dependency nahi). */
export async function readEnv() {
  const fromProcess = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  if (fromProcess.url && fromProcess.key) return fromProcess;

  try {
    const text = await readFile("apps/web/.env.local", "utf8");
    const map = {};
    for (const line of text.split("\n")) {
      const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (match) map[match[1]] = match[2].replace(/^["']|["']$/g, "").trim();
    }
    return { url: map.NEXT_PUBLIC_SUPABASE_URL, key: map.SUPABASE_SERVICE_ROLE_KEY };
  } catch {
    return {};
  }
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function redactRows(rows, redact) {
  if (!redact || redact.length === 0) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const field of redact) if (field in copy) copy[field] = "***";
    return copy;
  });
}

/**
 * Poora backup — `backup-daily.mjs` bhi isi ko bulata hai (duplicate code nahi).
 * Return: { dir, total, manifest }
 */
export async function runBackup({ tenant = null, out = "backups", quiet = false, env: givenEnv = null } = {}) {
  const args = { tenant, out };
  const env = givenEnv ?? (await readEnv());
  if (!env.url || !env.key) {
    throw new Error("Supabase URL / service role key nahi mile (apps/web/.env.local dekhein)");
  }

  const supabase = createClient(env.url, env.key, { auth: { persistSession: false } });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = join(args.out, stamp);
  await mkdir(dir, { recursive: true });

  const manifest = { createdAt: new Date().toISOString(), tenant: args.tenant, tables: {} };
  let total = 0;

  for (const table of TABLES) {
    let rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      let query = supabase.from(table.name).select("*").range(from, from + PAGE_SIZE - 1);
      if (args.tenant && table.tenantColumn) {
        const { data: tenant } = await supabase.from("tenants").select("id").eq("slug", args.tenant).maybeSingle();
        if (!tenant) {
          console.error(`✗ tenant not found: ${args.tenant}`);
          process.exit(1);
        }
        query = query.eq(table.tenantColumn, tenant.id);
      } else if (args.tenant && table.name === "tenants") {
        query = query.eq("slug", args.tenant);
      }
      const { data, error } = await query;
      if (error) {
        console.error(`✗ ${table.name}: ${error.message}`);
        process.exit(1);
      }
      rows = rows.concat(data ?? []);
      if ((data ?? []).length < PAGE_SIZE) break;
    }

    rows = redactRows(rows, table.redact);
    const json = JSON.stringify(rows, null, 2);
    await writeFile(join(dir, `${table.name}.json`), json, "utf8");
    manifest.tables[table.name] = { rows: rows.length, sha256: sha256(json) };
    total += rows.length;
    if (!quiet) process.stdout.write(`  ${table.name.padEnd(24)} ${rows.length}\n`);
  }

  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  if (!quiet) process.stdout.write(`\n✓ ${total} rows → ${dir}\n  manifest.json (row counts + checksum)\n`);

  return { dir, total, manifest };
}

async function main() {
  const args = parseArgs(process.argv);
  try {
    await runBackup({ tenant: args.tenant, out: args.out });
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith("backup.mjs")) {
  await main();
}

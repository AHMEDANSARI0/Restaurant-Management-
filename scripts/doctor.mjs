#!/usr/bin/env node
/**
 * npm run doctor
 *
 * Sab kuch check karta hai: Node version, .env.local, workspace links,
 * Supabase connection, aur migrations. Har cheez Hinglish mein batata hai.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const MIGRATIONS = [
  "0001_foundation.sql",
  "0002_seed.sql",
  "0003_menu_tax.sql",
  "0004_orders.sql",
  "0005_seed_menu.sql",
  "0006_kds.sql",
  "0007_payments.sql",
  "0008_refunds_reports.sql",
  "0009_discounts.sql",
  "0010_public_ordering.sql",
  "0011_inventory.sql",
  "0012_crm.sql",
  "0013_imports.sql",
  "0014_expenses.sql",
  "0015_branches.sql",
  "0016_notifications.sql",
  "0017_campaigns.sql",
];

const REQUIRED = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SESSION_SECRET",
];

const PLACEHOLDERS = ["your-project.supabase.co", "your-anon-key", "your-service-role-key", "change-me"];

const results = [];

function record(label, ok, detail = "") {
  results.push({ label, ok, detail });
  process.stdout.write(`${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}\n`);
}

function warn(label, detail) {
  results.push({ label, ok: true, detail });
  process.stdout.write(`! ${label} — ${detail}\n`);
}

function log(message = "") {
  process.stdout.write(`${message}\n`);
}

async function loadEnvLocal() {
  const candidates = [join(ROOT, "apps", "web", ".env.local"), join(ROOT, ".env.local")];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) return null;

  const text = await readFile(path, "utf8");
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (match) env[match[1]] = match[2].trim();
  }
  return { path, env };
}

async function main() {
  log("");
  log("Restaurant SaaS — doctor");
  log("=======================");
  log("");

  const major = Number(process.versions.node.split(".")[0]);
  record(`Node.js ${process.versions.node}`, major >= 20, major >= 20 ? "" : "Node 20+ chahiye (nodejs.org)");

  const loaded = await loadEnvLocal();
  const env = loaded?.env ?? null;
  if (!loaded) {
    record("apps/web/.env.local", false, "mojood nahi — `npm run setup` chalayein");
  } else {
    const relative = loaded.path.replace(ROOT, ".").replace(/\\/g, "/");
    const inRightPlace = relative === "./apps/web/.env.local";
    record(
      `env file: ${relative}`,
      inRightPlace,
      inRightPlace ? "" : "Next sirf apps/web/.env.local padhta hai — file ko wahin shift karein (`move .env.local apps\\web\\.env.local`)",
    );

    for (const key of REQUIRED) {
      const value = env[key] ?? "";
      const isPlaceholder = PLACEHOLDERS.some((needle) => value.includes(needle));
      const ok = value !== "" && !isPlaceholder && (key !== "SESSION_SECRET" || value.length >= 32);

      if (key === "NEXT_PUBLIC_SUPABASE_URL" && value !== "" && !isPlaceholder) {
        if (!/^https:\/\//.test(value)) {
          const looksLikeDb = /^postgres(ql)?:\/\//i.test(value) || value.includes("pooler.supabase.com");
          record(
            `  ${key}`,
            false,
            looksLikeDb
              ? "ye DATABASE connection string hai — yahan Project URL chahiye: https://<project-ref>.supabase.co (Settings → API → Project URL)"
              : "https:// se shuru hona chahiye (Settings → API → Project URL)",
          );
          continue;
        }
        if (!value.includes(".supabase.co")) {
          record(`  ${key}`, false, ".supabase.co wala Project URL daalein (Settings → API)");
          continue;
        }
      }

      record(`  ${key}`, ok, ok ? "" : "khaali ya placeholder hai");
    }

    if (!env.DEV_TENANT_SLUG) {
      warn("DEV_TENANT_SLUG", "set nahi — localhost par demo tenant ke liye `demo` rakhein");
    } else {
      record(`  DEV_TENANT_SLUG=${env.DEV_TENANT_SLUG}`, true);
    }
  }

  const link = join(ROOT, "node_modules", "@restaurant", "money");
  record("workspace packages linked", existsSync(link), existsSync(link) ? "" : "`npm install` chalayein");

  const migrationsDir = join(ROOT, "supabase", "migrations");
  const missingMigrations = MIGRATIONS.filter((file) => !existsSync(join(migrationsDir, file)));
  record(
    `${MIGRATIONS.length} migrations mojood`,
    missingMigrations.length === 0,
    missingMigrations.length === 0 ? "" : `missing: ${missingMigrations.join(", ")}`,
  );

  if (env?.NEXT_PUBLIC_SUPABASE_URL?.startsWith("https://") && env?.SUPABASE_SERVICE_ROLE_KEY) {
    log("");
    log("Supabase connection check…");
    try {
      const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/rest/v1/tenants?select=id&limit=1`, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      });

      if (response.ok) {
        const rows = await response.json();
        record("Supabase reachable + `tenants` table", true, `${Array.isArray(rows) ? rows.length : 0} row(s)`);

        const { count } = await tenantCount(env, "orders");
        if (count === null) {
          record("`orders` table", false, "0004_orders.sql chalana reh gaya hai");
        } else {
          const { count: paymentCount } = await tenantCount(env, "order_payments");
          const { count: discountCount } = await tenantCount(env, "discounts");
          record("`order_payments` table (Phase 3)", paymentCount !== null, paymentCount === null ? "0007_payments.sql chalayein" : "");
          record("`discounts` table (Phase 5)", discountCount !== null, discountCount === null ? "0009_discounts.sql chalayein" : "");
          const { count: memberCount } = await tenantCount(env, "branch_members");
          record(
            "`branch_members` table (Phase 13)",
            memberCount !== null,
            memberCount === null ? "0015_branches.sql chalayein" : "",
          );
          const { count: campaignCount } = await tenantCount(env, "campaigns");
          record(
            "`campaigns` table (Phase 15)",
            campaignCount !== null,
            campaignCount === null ? "0017_campaigns.sql chalayein" : "",
          );
          const { count: notifCount } = await tenantCount(env, "notification_settings");
          record(
            "`notification_settings` table (Phase 12)",
            notifCount !== null,
            notifCount === null ? "0016_notifications.sql chalayein" : "",
          );
          const { count: outboxCount } = await tenantCount(env, "notifications");
          record(
            "`notifications` outbox (Phase 12)",
            outboxCount !== null,
            outboxCount === null ? "0016_notifications.sql chalayein" : "",
          );
          const { count: expenseCount } = await tenantCount(env, "expenses");
          record(
            "`expenses` table (Phase 11)",
            expenseCount !== null,
            expenseCount === null ? "0014_expenses.sql chalayein" : "",
          );
          const { count: importCount } = await tenantCount(env, "import_batches");
          record(
            "`import_batches` table (Phase 10)",
            importCount !== null,
            importCount === null ? "0013_imports.sql chalayein" : "",
          );
          const { count: customerCount } = await tenantCount(env, "customers");
          record(
            "`customers` table (Phase 9)",
            customerCount !== null,
            customerCount === null ? "0012_crm.sql chalayein" : "",
          );
          const { count: stockCount } = await tenantCount(env, "stock_movements");
          record(
            "`stock_movements` table (Phase 8)",
            stockCount !== null,
            stockCount === null ? "0011_inventory.sql chalayein" : "",
          );
          const { count: publicAttemptCount } = await tenantCount(env, "public_order_attempts");
          record(
            "`public_order_attempts` table (Phase 7)",
            publicAttemptCount !== null,
            publicAttemptCount === null ? "0010_public_ordering.sql chalayein" : "",
          );
        }
      } else if (response.status === 404) {
        record("Supabase reachable", false, "URL galat lagta hai (Settings → API se dobara lein)");
      } else if (response.status === 403) {
        const text = await response.text().catch(() => "");
        if (/42501/.test(text) || /GRANT .* ON public\./i.test(text)) {
          record(
            "Supabase privileges",
            false,
            "connection aur key theek — bas grants missing hain: `supabase/grants.sql` SQL Editor mein chalayein",
          );
        } else {
          record("Supabase key", false, `HTTP 403 — ${text.replace(/\s+/g, " ").slice(0, 100)}`);
        }
      } else if (response.status === 401) {
        record("Supabase key", false, "service_role key galat hai");
      } else {
        record("Supabase reachable", false, `HTTP ${response.status}`);
      }
    } catch (error) {
      record("Supabase reachable", false, error instanceof Error ? error.message : "network error");
    }
  }

  const failed = results.filter((row) => !row.ok);
  log("");
  log("-----------------------");
  if (failed.length === 0) {
    log("✓ Sab theek hai — `npm run dev` chalayein, phir http://localhost:3000/pin (PIN 1234)");
  } else {
    log(`✗ ${failed.length} cheez theek karni hai:`);
    for (const row of failed) log(`   - ${row.label.trim()}${row.detail ? `: ${row.detail}` : ""}`);
    log("");
    log("Tip: pehli dafa hain to `npm run setup` chalayein.");
  }
  log("");
}

async function tenantCount(env, table) {
  try {
    const response = await fetch(
      `${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?select=id&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          prefer: "count=exact",
        },
      },
    );
    if (!response.ok) return { count: null };
    const rows = await response.json();
    return { count: Array.isArray(rows) ? rows.length : 0 };
  } catch {
    return { count: null };
  }
}

main().catch((error) => {
  log(`✗ Doctor chalte hue error: ${error.message}`);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * npm run sql:all
 *
 * Saari migrations ko TARTEEB se ek hi file mein jodta hai:
 *     supabase/all-migrations.sql
 *
 * Iska faida: Supabase SQL Editor mein 13 dafa copy-paste karne ki bajaye
 * ek hi dafa paste karke Run karein. (Read-only — migrations ko chhoota nahi,
 * sirf ek nayi file banata hai.)
 *
 * Options:
 *     node scripts/combine-migrations.mjs --out some/other.sql
 */

import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");

/** Yehi tarteeb zaroori hai — 0001 pehle. */
export const ORDER = [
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
  "0018_tables.sql",
  "0019_tables_service.sql",
  "0020_item_payments.sql",
  "0021_courses.sql",
  "0022_delivery.sql",
  "0023_sessions.sql",
  "0024_group_cart.sql",
  "0025_reservations.sql",
  "0026_website.sql",
  "0027_delivery_zones.sql",
  "0028_addon_orders.sql",
  "0029_payables.sql",
  "0030_accounting.sql",
  "0031_payment_claims.sql",
  "0032_credit_notes_recurring.sql",
  "0033_petty_cash_fiscal.sql",
  "0034_menu_media_pricing.sql",
  "0035_website_foundation.sql",
  // website marketing (public menu, delivery check, reviews, contact)
  "0036_website_marketing.sql",
  // online ordering W2 (settings, slots, OTP, guest data)
  "0037_ordering_w2.sql",
  // QR table W3 (signed token context, rounds, order-again, abuse limits)
  "0038_table_qr_w3.sql",
  // website admin W4 (branding, recipe note, photo bucket)
  "0039_website_admin_w4.sql",
  "0040_demo_sites.sql",
  "0041_plans_limits.sql",
  "0042_billing_invoices.sql",
  "0043_platform_ops.sql",
  "0044_tenant_onboarding.sql",
  "0045_tenant_offboarding.sql",
  // khata / customer udhaar (customer ledger, limit + aging)
  "0046_khata.sql",
  // menu depth: dish photos, variants, channel price, tags (read side)
  "0047_menu_depth.sql",
  // website cart: context, delivery quote, order place (server-side pricing)
  "0048_site_cart.sql",
  // website online payment: guest claim view + admin queue source
  "0049_site_payment.sql",
  // website order: time slot + risk-based OTP (DB-enforced)
  "0050_site_slot_otp.sql",
  "0051_site_cart_modifiers.sql",
  "0052_modules.sql",
  "0053_billing_snapshots.sql",
  "0054_order_drafts.sql",
  "0055_pos_completion.sql",
  "0056_kds_live.sql",
  "0057_ledger.sql",
  // reports depth: 11 report kinds, X/Z, reconcile, ledger P&L reads
  "0058_reports_depth.sql",
  // offline day: order line rounds (KDS grouping)
  "0059_offline_rounds.sql",
  "0060_security.sql",
  "0061_advanced.sql",
];

function log(message = "") {
  process.stdout.write(`${message}\n`);
}

function outPath() {
  const index = process.argv.indexOf("--out");
  if (index >= 0 && process.argv[index + 1]) return join(process.cwd(), process.argv[index + 1]);
  return join(ROOT, "supabase", "all-migrations.sql");
}

async function main() {
  log("");
  log("Migrations jod rahe hain (ek file)");
  log("-------------------------------");

  const present = [];
  const missing = [];
  for (const file of ORDER) {
    if (existsSync(join(MIGRATIONS_DIR, file))) present.push(file);
    else missing.push(file);
  }

  // ORDER mein list na hui nayi migration khud-ba-khud aakhir mein (tarteeb barqarar)
  const known = new Set(ORDER);
  const extra = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql") && !known.has(file))
    .sort();
  if (extra.length > 0) {
    log(`! ${extra.length} migration script ki list mein nahi thi — aakhir mein jod di: ${extra.join(", ")}`);
    present.push(...extra);
  }

  if (present.length === 0) {
    log("✗ supabase/migrations mein koi file nahi mili — project root se chalayein.");
    process.exit(1);
  }

  if (missing.length > 0) {
    log(`! ${missing.length} file(s) missing: ${missing.join(", ")}`);
    log("  (in ke baghair bani file adhoori hogi — pehle wo file(s) laayein, phir ye script dobara chalayein)");
  }

  const parts = [
    "-- ============================================================",
    "--  RESTAURANT SAAS — SAARI MIGRATIONS EK FILE MEIN",
    "--  Supabase → SQL Editor → poora paste karein → Run",
    "--  Tarteeb: " + present.map((file) => file.replace(".sql", "")).join(" → "),
    "--  Ye file scripts/combine-migrations.mjs ne banayi hai (dobara na likhein).",
    "-- ============================================================",
    "",
  ];

  for (const [index, file] of present.entries()) {
    const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    parts.push(
      "",
      "-- ============================================================",
      `--  ${String(index + 1).padStart(2, "0")}/${present.length}  ${file}`,
      "-- ============================================================",
      "",
      sql.trim(),
      "",
    );
  }

  // Grants (agar file mojood hai) — naye Supabase projects mein zaroori ho sakti hai
  const grantsPath = join(ROOT, "supabase", "grants.sql");
  if (existsSync(grantsPath)) {
    const grants = await readFile(grantsPath, "utf8");
    parts.push(
      "",
      "-- ============================================================",
      "--  Aakhir mein: PRIVILEGES (anon / authenticated / service_role)",
      "-- ============================================================",
      "",
      grants
        .split("\n")
        .filter((line) => !line.trim().toLowerCase().startsWith("select "))
        .filter((line) => !/^\s*has_table_privilege/i.test(line))
        .filter((line) => !/^\s*from pg_tables/i.test(line))
        .filter((line) => !/^\s*where t\.schemaname/i.test(line))
        .filter((line) => !/^\s*order by t\.tablename/i.test(line))
        .join("\n")
        .trim(),
      "",
    );
  }

  const target = outPath();
  const text = parts.join("\n");
  await writeFile(target, `${text}\n`, "utf8");

  const relative = target.replace(ROOT, ".").replace(/\\/g, "/");
  log("");
  log(`✓ ${present.length} file(s) jod di gayin`);
  log(`  File : ${relative}`);
  log(`  Size : ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
  log("");
  log("Ab:");
  log("  1) Supabase → SQL Editor → New query");
  log("  2) Us file ka poora content paste karein");
  log(`     (Windows: notepad "${target}" → Ctrl+A → Ctrl+C)`);
  log("  3) Run → 'Success. No rows returned' aana chahiye");
  log("  4) Phir: node scripts/check-conn.mjs   (ya npm run conn)");
  log("");
  if (missing.length > 0) {
    log("! Yaad rahe: missing files ke baghair app ke kuch hisse kaam nahi karenge.");
    log("");
  }
}

main().catch((error) => {
  log(`✗ Fail: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

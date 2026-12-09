#!/usr/bin/env node
/**
 * Phase 58 — tenant / entitlement CLI.
 *
 *   npm run tenant:create -- --name "Karahi House" --slug karahi-house --city Karachi
 *        → tenant, branch, payment methods (cash/card/gift_card), default modules,
 *          aur ek owner invite (email ke saath) — ek hi command mein.
 *
 *   npm run entitlement:set -- --tenant <uuid|slug> --module gift_cards --on
 *   npm run entitlement:set -- --tenant <slug> --module gift_cards --off
 *   npm run entitlement:set -- --tenant <slug> --plan growth      (plan ka default set)
 *   npm run entitlement:list -- --tenant <slug>
 *
 *   npm run demo:reset -- --tenant demo [--yes]
 *        → demo tenant ka sirf transaction data saaf (orders, payments, refunds,
 *          shifts, day closes, gift card txns) — menu/branches/staff chhorta hai.
 *
 * Sab kuch `--dry-run` se pehle dikhaya ja sakta hai. Ye script DB write karti hai,
 * is liye `SUPABASE_SERVICE_ROLE_KEY` chahiye — aur demo:reset ke liye `--yes`
 * lazmi (galti se asli data na jaye).
 */
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const command = args[0] ?? "help";

function flag(name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return null;
  const next = args[index + 1];
  return next && !next.startsWith("--") ? next : true;
}

const has = (name) => args.includes(`--${name}`);
const dryRun = has("dry-run");

function require_(name, value) {
  if (!value || value === true) {
    console.error(`missing --${name}`);
    process.exit(1);
  }
  return value;
}

function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("NEXT_PUBLIC_SUPABASE_URL aur SUPABASE_SERVICE_ROLE_KEY chahiye (apps/web/.env.local).");
    process.exit(1);
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Module registry se defaults (source of truth: apps/web/lib/modules/registry.ts). */
function moduleDefault(code) {
  const fs = require("node:fs");
  const source = fs.readFileSync("apps/web/lib/modules/registry.ts", "utf8");
  const match = new RegExp(`code: "${code}"[^}]*defaultEnabled: (true|false)`).exec(source);
  if (!match) return null;
  return match[1] === "true";
}

const DEFAULT_MODULES = () => {
  const fs = require("node:fs");
  const source = fs.readFileSync("apps/web/lib/modules/registry.ts", "utf8");
  return [...source.matchAll(/code: "([a-z_]+)"[^}]*kind: "([a-z]+)", frozen: (true|false), defaultEnabled: (true|false)/g)].map(
    ([, code, kind, frozen, def]) => ({ code, kind, frozen: frozen === "true", def: def === "true" }),
  );
};

async function findTenant(supabase, ref) {
  const { data: byId } = /^[0-9a-f-]{36}$/i.test(ref)
    ? await supabase.from("tenants").select("id, name, slug, plan_id").eq("id", ref).maybeSingle()
    : await supabase.from("tenants").select("id, name, slug, plan_id").eq("slug", ref).maybeSingle();
  return byId ?? null;
}

async function createTenant() {
  const name = require_("name", flag("name"));
  const slug = String(require_("slug", flag("slug"))).toLowerCase();
  const city = flag("city") ?? "Karachi";
  const timezone = flag("timezone") ?? "Asia/Karachi";
  const ownerEmail = flag("owner-email") ?? null;

  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) {
    console.error("slug sirf a-z, 0-9 aur '-' (2–41 chars) ho sakta hai.");
    process.exit(1);
  }

  const plan = flag("plan") ?? "starter";
  console.log(`tenant: ${name} (${slug}) · plan ${plan} · ${city}`);

  if (dryRun) {
    console.log("dry-run — kuch nahi likha gaya. Bina --dry-run chalayein.");
    return;
  }

  const supabase = client();

  const { data: existing } = await supabase.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (existing) {
    console.error(`slug pehle se mojood hai: ${slug}`);
    process.exit(1);
  }

  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .insert({ name, slug, plan_id: plan })
    .select("id")
    .single();

  if (tenantError) {
    console.error("tenant nahi bana:", tenantError.message);
    process.exit(1);
  }

  const tenantId = tenant.id;

  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .insert({ tenant_id: tenantId, name, code: "MAIN", city, timezone, is_active: true })
    .select("id")
    .single();

  if (branchError) {
    console.error("branch nahi bana:", branchError.message);
    process.exit(1);
  }

  // Payment methods: gift_card bhi (Phase 58) — warna POS ki list mein nahi aata.
  await supabase.from("payment_methods").insert([
    { tenant_id: tenantId, code: "cash", name: "Cash", requires_proof: false, sort_order: 1 },
    { tenant_id: tenantId, code: "card", name: "Card terminal", requires_proof: false, sort_order: 2 },
    { tenant_id: tenantId, code: "wallet_transfer", name: "Wallet / bank transfer", requires_proof: true, sort_order: 3 },
    { tenant_id: tenantId, code: "gift_card", name: "Gift card", requires_proof: false, sort_order: 4 },
  ]);

  // Modules: registry ke default jin par (core + kuch features).
  const rows = DEFAULT_MODULES()
    .filter((row) => row.def)
    .map((row) => ({ tenant_id: tenantId, module_code: row.code, enabled: true, source: "system" }));

  if (rows.length > 0) {
    const { error: moduleError } = await supabase.from("tenant_modules").insert(rows);
    if (moduleError) console.warn("modules warning:", moduleError.message);
  }

  if (ownerEmail) {
    // Owner profile: email se Supabase user banayein, phir profile.
    const { data: created, error: userError } = await supabase.auth.admin.createUser({
      email: ownerEmail,
      email_confirm: true,
    });
    if (userError) {
      console.warn("owner create warning:", userError.message);
    } else if (created?.user) {
      const { error: profileError } = await supabase.from("profiles").insert({
        auth_user_id: created.user.id,
        tenant_id: tenantId,
        branch_id: branch.id,
        full_name: "Owner",
        role: "owner",
      });
      if (profileError) console.warn("owner profile warning:", profileError.message);
    }
  }

  console.log(`✓ tenant ${tenantId}`);
  console.log(`✓ branch ${branch.id}`);
  console.log(`✓ modules ${rows.length} · payment methods 4${ownerEmail ? ` · invite ${ownerEmail}` : ""}`);
  console.log(`\nAb: https://${slug}.<host> par login karein (ya DEV_TENANT_SLUG=${slug}).`);
}

async function setEntitlement() {
  const ref = require_("tenant", flag("tenant"));
  const moduleCode = flag("module");
  const plan = flag("plan");
  const on = has("on");
  const off = has("off");

  if (!plan && (!moduleCode || moduleCode === true || (!on && !off))) {
    console.error("--module ke saath --on ya --off chahiye (ya --plan <name>).");
    process.exit(1);
  }

  const supabase = client();
  const tenant = await findTenant(supabase, ref);
  if (!tenant) {
    console.error(`tenant nahi mila: ${ref}`);
    process.exit(1);
  }

  if (plan) {
    const { error } = await supabase.from("tenants").update({ plan_id: plan }).eq("id", tenant.id);
    if (error) {
      console.error("plan set nahi hua:", error.message);
      process.exit(1);
    }
    console.log(`✓ ${tenant.slug}: plan = ${plan}`);
    return;
  }

  const isEnabled = Boolean(on);
  const isFrozen = moduleDefault(moduleCode) === null;
  if (isFrozen) {
    console.error(`module registry mein nahi: ${moduleCode}`);
    process.exit(1);
  }

  if (dryRun) {
    console.log(`dry-run — ${tenant.slug}: ${moduleCode} = ${isEnabled ? "on" : "off"}`);
    return;
  }

  const { error } = await supabase
    .from("tenant_modules")
    .upsert(
      {
        tenant_id: tenant.id,
        module_code: moduleCode,
        enabled: isEnabled,
        source: "owner",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,module_code" },
    );

  if (error) {
    console.error("entitlement set nahi hua:", error.message);
    process.exit(1);
  }

  console.log(`✓ ${tenant.slug}: ${moduleCode} = ${isEnabled ? "on" : "off"}`);
  console.log("Note: server ka module cache 30s tak purana reh sakta hai.");
}

async function listEntitlements() {
  const ref = require_("tenant", flag("tenant"));
  const supabase = client();
  const tenant = await findTenant(supabase, ref);
  if (!tenant) {
    console.error(`tenant nahi mila: ${ref}`);
    process.exit(1);
  }

  const { data } = await supabase
    .from("tenant_modules")
    .select("module_code, enabled")
    .eq("tenant_id", tenant.id)
    .order("module_code");

  console.log(`${tenant.name} (${tenant.slug}) · plan ${tenant.plan_id ?? "—"}`);
  for (const row of data ?? []) {
    console.log(`  ${row.enabled ? "on " : "off"}  ${row.module_code}`);
  }
}

async function resetDemo() {
  const ref = flag("tenant") ?? "demo";
  const supabase = client();
  const tenant = await findTenant(supabase, ref);
  if (!tenant) {
    console.error(`tenant nahi mila: ${ref}`);
    process.exit(1);
  }

  const tables = [
    "order_payments",
    "order_item_modifiers",
    "order_items",
    "orders",
    "refunds",
    "cash_shifts",
    "day_closes",
    "gift_card_txns",
    "gift_cards",
    "manager_overrides",
    "audit_log",
  ];

  console.log(`demo:reset — ${tenant.slug} (${tenant.id})`);
  for (const table of tables) {
    const { count } = await supabase
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("tenant_id", tenant.id);
    console.log(`  ${table.padEnd(22)} ${count ?? 0}`);
  }

  if (dryRun) {
    console.log("\ndry-run — kuch delete nahi hua.");
    return;
  }

  if (!has("yes")) {
    console.error("\nAsli delete ke liye --yes lagayein (ya --dry-run se sirf ginti dekhein).");
    process.exit(1);
  }

  for (const table of tables) {
    const { error } = await supabase.from(table).delete().eq("tenant_id", tenant.id);
    if (error) console.warn(`  ${table}: ${error.message}`);
  }

  console.log("\n✓ demo data saaf — menu, branches, staff aur settings waisay hain.");
}

const commands = {
  "tenant:create": createTenant,
  "entitlement:set": setEntitlement,
  "entitlement:list": listEntitlements,
  "demo:reset": resetDemo,
};

function help() {
  console.log(`Phase 58 admin CLI

  node scripts/tenant-admin.mjs tenant:create --name "Karahi House" --slug karahi-house [--city Karachi] [--plan starter] [--owner-email a@b.c] [--dry-run]
  node scripts/tenant-admin.mjs entitlement:set --tenant <slug|uuid> --module gift_cards --on|--off
  node scripts/tenant-admin.mjs entitlement:set --tenant <slug> --plan growth
  node scripts/tenant-admin.mjs entitlement:list --tenant <slug>
  node scripts/tenant-admin.mjs demo:reset --tenant demo [--yes] [--dry-run]
`);
}

const run = commands[command];
if (!run) {
  help();
  process.exit(command === "help" ? 0 : 1);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

#!/usr/bin/env node
/**
 * npm run doctor
 *
 * "Kya masla hai?" — aik hi command mein poora check:
 *   1. Env (keys mojood hain ya placeholder)
 *   2. Files (migrations, expected-files)
 *   3. Database (migrations lage ya nahi, demo tenant ka data, menu, tables, PIN)
 *   4. Website order ka raasta (site_menu / site_order_context RPC chalti hain?)
 *   5. Chalti hui app (agar dev server on hai): /api/health, /pos, CSP + hydration
 *
 * Kuch bhi likhta (create/update) nahi karta — sirf parhta hai.
 *
 *     npm run doctor
 *     npm run doctor -- --port 3000 --slug pilot-karahi
 *
 * Aakhir mein `doctor-report.txt` bana deta hai — wohi file bhej dein.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const PORT = argValue("port", process.env.PORT ?? "3000");
const APP_URL = argValue("url", process.env.APP_URL ?? `http://localhost:${PORT}`);
const SLUG = argValue("slug", "");

const lines = [];
let failures = 0;
let warnings = 0;

function head(text) {
  lines.push("");
  lines.push(`── ${text} ${"─".repeat(Math.max(2, 58 - text.length))}`);
}
function ok(text, detail = "") {
  lines.push(`  OK    ${text}${detail ? `  (${detail})` : ""}`);
}
function warn(text, detail = "") {
  warnings += 1;
  lines.push(`  WARN  ${text}${detail ? `  (${detail})` : ""}`);
}
function fail(text, hint = "") {
  failures += 1;
  lines.push(`  FAIL  ${text}${hint ? `\n         → ${hint}` : ""}`);
}
function info(text) {
  lines.push(`  ····  ${text}`);
}

// ---------------------------------------------------------------- env

function parseEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = {
  ...parseEnvFile(join(ROOT, ".env")),
  ...parseEnvFile(join(ROOT, ".env.local")),
  ...parseEnvFile(join(ROOT, "apps/web/.env")),
  ...parseEnvFile(join(ROOT, "apps/web/.env.local")),
  ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)),
};

function checkEnv() {
  head("1. Env (keys)");

  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 20) ok(`Node.js ${process.versions.node}`);
  else fail(`Node.js ${process.versions.node} purana hai`, "Node 20 ya naya chahiye (nodejs.org)");

  if (!existsSync(join(ROOT, "node_modules/@restaurant/money"))) {
    fail("workspace packages link nahi hain", "npm install chalayein (repo ki jarr mein)");
  } else ok("workspace packages linked");

  if (!existsSync(join(ROOT, "apps/web/.env.local"))) {
    if (existsSync(join(ROOT, ".env.local"))) {
      fail(
        ".env.local ghalat jagah hai (repo root mein)",
        "Next sirf apps/web/.env.local padhta hai — file wahan shift karein",
      );
    } else {
      warn("apps/web/.env.local nahi mila", "npm run setup chalayein");
    }
  } else ok("apps/web/.env.local maujood");


  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  const service = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const secret = env.SESSION_SECRET ?? "";

  if (!url || url.includes("your-project")) {
    fail("NEXT_PUBLIC_SUPABASE_URL set nahi hai", "Supabase → Settings → API → Project URL");
  } else if (!/^https:\/\/.+\.supabase\.co$/.test(url)) {
    warn("NEXT_PUBLIC_SUPABASE_URL ka shape ajeeb hai", url);
  } else {
    ok("NEXT_PUBLIC_SUPABASE_URL", url.replace(/\/\/.*\./, "//<project>."));
  }

  if (!anon || anon.includes("your-anon-key") || anon.length < 40) {
    fail("NEXT_PUBLIC_SUPABASE_ANON_KEY theek nahi", "Settings → API → anon public key (40+ chars)");
  } else ok("NEXT_PUBLIC_SUPABASE_ANON_KEY", `${anon.length} chars`);

  if (!service || service.includes("your-service-role-key") || service.length < 40) {
    fail("SUPABASE_SERVICE_ROLE_KEY theek nahi", "Settings → API → service_role key (server ke liye, kisi ko na dein)");
  } else ok("SUPABASE_SERVICE_ROLE_KEY", `${service.length} chars`);

  if (!secret || secret.includes("change-me") || secret.length < 32) {
    fail("SESSION_SECRET chhota/placeholder hai (kam az kam 32 chars)", "npm run setup khud bana deta hai");
  } else ok("SESSION_SECRET", `${secret.length} chars`);

  if (!env.NEXT_PUBLIC_APP_URL) warn("NEXT_PUBLIC_APP_URL set nahi", "masalan http://localhost:3000");
  else ok("NEXT_PUBLIC_APP_URL", env.NEXT_PUBLIC_APP_URL);

  if (!env.DEV_TENANT_SLUG) warn("DEV_TENANT_SLUG set nahi", "localhost par demo tenant ke liye `demo` rakhein");
  else ok("DEV_TENANT_SLUG", env.DEV_TENANT_SLUG);

  return { url, service, configured: Boolean(url && service) };
}

// ---------------------------------------------------------------- files

function checkFiles() {
  head("2. Files / migrations");

  const dir = join(ROOT, "supabase/migrations");
  if (!existsSync(dir)) {
    fail("supabase/migrations folder hi nahi mila", "repo adhoori copy hui hai — dobara extract karein");
    return;
  }

  const migrations = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  info(`migrations: ${migrations.length} (aakhri: ${migrations.at(-1) ?? "-"})`);

  const combined = join(ROOT, "supabase/all-migrations.sql");
  if (!existsSync(combined)) {
    fail("supabase/all-migrations.sql nahi bana", "npm run sql:all chala kar dobara doctor chalayein");
  } else {
    const text = readFileSync(combined, "utf8");
    const last = migrations.at(-1);
    if (last && !text.includes(last)) {
      warn("all-migrations.sql mein aakhri migration nahi hai", "npm run sql:all");
    } else ok("all-migrations.sql up to date");
  }

  const required = [
    "apps/web/middleware.ts",
    "apps/web/components/pos/pos-terminal.tsx",
    "apps/web/lib/website/cart.ts",
    "scripts/expected-files.json",
  ];
  const missing = required.filter((f) => !existsSync(join(ROOT, f)));
  if (missing.length > 0) fail(`repo files gum hain: ${missing.join(", ")}`, "installer se dobara install karein");
  else ok("repo ki zaroori files maujood hain");

  const sw = join(ROOT, "apps/web/public/sw.js");
  if (existsSync(sw)) {
    const text = readFileSync(sw, "utf8");
    if (text.includes("PRIVATE_PREFIXES")) ok("service worker staff pages cache nahi karta");
    else warn("purana service worker: /pos aur /admin ka HTML cache ho raha hai", "app files update karein (v4)");
  }
}

// ---------------------------------------------------------------- database

async function rest(url, key, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      prefer: "count=exact",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, count: response.headers.get("content-range") };
}

async function rpc(url, key, name, payload) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function checkDatabase({ url, service, configured }) {
  head("3. Database (Supabase)");

  if (!configured) {
    warn("DB check skip — Supabase keys nahi milein");
    return null;
  }

  const tenants = await rest(url, service, "tenants?select=id,slug,name,status&order=created_at&limit=20");
  if (tenants.status !== 200) {
    const body = JSON.stringify(tenants.body ?? "").slice(0, 200);
    if (tenants.status === 401) {
      fail("Supabase ne key rad ki (401)", "SUPABASE_SERVICE_ROLE_KEY galat hai — Settings → API se dobara lein");
    } else if (tenants.status === 403 && /42501|GRANT .* ON public/i.test(body)) {
      fail("connection theek, magar table grants missing (403)", "supabase/grants.sql Supabase SQL Editor mein chalayein");
    } else if (tenants.status === 404) {
      fail("Supabase URL galat lagta hai (404)", "NEXT_PUBLIC_SUPABASE_URL = https://<ref>.supabase.co");
    } else {
      fail(`tenants table nahi parhi (HTTP ${tenants.status})`, body);
    }
    return null;
  }

  const rows = Array.isArray(tenants.body) ? tenants.body : [];
  if (rows.length === 0) {
    fail("koi tenant nahi", "schema laga hai magar demo data nahi — demo-saas-seed.sql chalayein");
    return null;
  }

  info(`tenants: ${rows.length}`);
  for (const row of rows.slice(0, 8)) {
    info(`   - ${row.slug} (${row.status}) ${row.name}`);
  }

  const slug = SLUG || rows.find((r) => String(r.slug).startsWith("pilot"))?.slug || rows[0].slug;
  info(`aage ke checks is tenant par: ${slug}`);
  const tenant = rows.find((r) => r.slug === slug) ?? rows[0];

  // schema version markers — in columns ke baghair naye features chhup kar fail hote hain
  const markers = [
    ["orders?select=requested_for&limit=1", "0050 (website slot)"],
    ["ordering_settings?select=otp_threshold_minor,lead_time_minutes,slot_interval_minutes&limit=1", "0037/0050 (OTP + slots)"],
    ["modifier_groups?select=id,min_select,max_select&limit=1", "0003 (modifiers)"],
  ];
  for (const [path, label] of markers) {
    const res = await rest(url, service, path);
    if (res.status === 200) ok(`schema: ${label}`);
    else if (res.status === 404 || res.status === 400) {
      fail(`schema purana hai — ${label} nahi mila`, "supabase/all-migrations.sql Supabase SQL editor mein chalayein");
    } else warn(`schema check ajeeb (${label})`, `HTTP ${res.status}`);
  }

  // tenant ka data
  const checks = [
    ["branches", `branches?tenant_id=eq.${tenant.id}&select=id,name,is_active,online_ordering_enabled`],
    ["menu categories", `menu_categories?tenant_id=eq.${tenant.id}&select=id`],
    ["menu items", `menu_items?tenant_id=eq.${tenant.id}&select=id,is_active`],
    ["modifier groups", `modifier_groups?tenant_id=eq.${tenant.id}&select=id`],
    ["tables", `tables?tenant_id=eq.${tenant.id}&select=id`],
    ["payment methods", `payment_methods?tenant_id=eq.${tenant.id}&select=id`],
    ["staff (profiles)", `profiles?tenant_id=eq.${tenant.id}&select=id,role`],
  ];

  const counts = {};
  for (const [label, path] of checks) {
    const res = await rest(url, service, path);
    if (res.status !== 200) {
      warn(`${label} nahi parh sake`, `HTTP ${res.status}`);
      continue;
    }
    const list = Array.isArray(res.body) ? res.body : [];
    counts[label] = list;
    info(`${label}: ${list.length}`);
  }

  const branches = counts["branches"] ?? [];
  const online = branches.filter((b) => b.online_ordering_enabled && b.is_active);
  if (branches.length === 0) fail("is tenant ka koi branch nahi", "POS aur website dono branch ke baghair nahi chaltay");
  else if (online.length === 0) {
    warn("koi branch online ordering ke liye khula nahi", "Admin → Branches → 'Online ordering' on karein");
  } else ok(`online ordering wali branch: ${online[0].name}`);

  const items = counts["menu items"] ?? [];
  const active = items.filter((i) => i.is_active);
  if (active.length === 0) fail("menu mein koi active dish nahi", "POS khaali dikhega — menu import ya manually add karein");
  else ok(`active dishes: ${active.length}`);

  if ((counts["payment methods"] ?? []).length === 0) warn("koi payment method nahi", "POS par 'Cash' na hone se order band ho jata hai");
  if ((counts["staff (profiles)"] ?? []).length === 0) warn("koi staff profile nahi", "PIN login kaam nahi karega");

  return { url, service, tenant, slug };
}

async function checkOrderRpc({ url, service, slug }) {
  head("4. Website order ka DB raasta");

  const menu = await rpc(url, service, "site_menu", {
    p_tenant_slug: slug,
    p_diet: null,
    p_free: null,
    p_channel: "online",
  });
  if (menu.status !== 200) {
    fail(`site_menu RPC fail (HTTP ${menu.status})`, JSON.stringify(menu.body).slice(0, 200));
  } else {
    const items = menu.body?.items ?? [];
    ok(`site_menu chalti hai (${items.length} dishes)`);
    const withMods = items.filter((i) => (i.modifiers ?? []).length > 0);
    if (items.length > 0) info(`modifiers wali dishes: ${withMods.length} / ${items.length}`);
    const variants = items.filter((i) => (i.variants ?? []).length > 0).length;
    info(`variants (half/full) wali dishes: ${variants}`);
  }

  const context = await rpc(url, service, "site_order_context", { p_tenant_slug: slug });
  if (context.status !== 200) {
    fail(`site_order_context RPC fail (HTTP ${context.status})`, JSON.stringify(context.body).slice(0, 200));
  } else {
    const body = context.body ?? {};
    ok(`site_order_context chalti hai (can_order=${body.can_order})`);
    if (body.can_order === false) {
      warn("website se order band hai", body.busy_paused ? "kitchen paused hai" : "branch/online ordering settings dekhein");
    }
  }

  const slots = await rpc(url, service, "site_order_slots", { p_tenant_slug: slug, p_days: 1 });
  if (slots.status === 200) {
    const n = Array.isArray(slots.body) ? slots.body.length : (slots.body?.slots ?? []).length;
    ok(`site_order_slots chalti hai (${n} slots aaj)`, n === 0 ? "lead time barha hua ho sakta hai" : "");
  } else warn("site_order_slots RPC nahi chali", `HTTP ${slots.status}`);
}

// ---------------------------------------------------------------- live app

async function checkApp() {
  head(`5. Chalti hui app (${APP_URL})`);

  let health;
  try {
    health = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(8000) });
  } catch {
    warn("dev server band hai — live checks skip", "npm run dev chala kar dobara doctor chalayein");
    return;
  }

  const healthBody = await health.text();
  if (health.ok) ok(`/api/health: ${health.status}`, healthBody.slice(0, 120));
  else fail(`/api/health ne ${health.status} diya`, healthBody.slice(0, 300));

  let pos;
  try {
    pos = await fetch(`${APP_URL}/pos`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  } catch (error) {
    warn("page fetch fail", String(error).slice(0, 120));
    return;
  }

  if (pos.status === 307 || pos.status === 302) {
    info(`/pos → ${pos.headers.get("location")} (login/PIN ke baghair normal hai)`);
    // CSP redirect par nahi hoti — jis page par bheja gaya wahan se dekhein
    try {
      const target = new URL(pos.headers.get("location") ?? "/pin", APP_URL).toString();
      pos = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(15000) });
    } catch {
      /* ignore */
    }
  }

  if (pos.status === 200) {
    const html = await pos.text();
    ok("/pos ka HTML mila", `${Math.round(html.length / 1024)} KB`);
    const hasChunks = /<script[^>]+src="\/_next\/static/.test(html);
    if (hasChunks) ok("client JS chunks page mein lage hain");
    else fail("page mein client JS nahi — kuch bhi click kaam nahi karega");
  } else {
    warn(`/pos ne ${pos.status} diya`, "setup page ya error ho sakta hai");
  }

  // CSP: dev mein 'unsafe-eval' ke baghair React hydrate nahi hota (POS "add nahi hota" ki asli wajah)
  const csp = pos.headers.get("content-security-policy") ?? "";
  if (!csp) {
    warn("CSP header nahi mila");
  } else {
    const devMode = (env.NODE_ENV ?? "development") !== "production";
    const hasEval = csp.includes("unsafe-eval");
    if (devMode && !hasEval) {
      fail(
        "CSP dev mein 'unsafe-eval' rok rahi hai — page dikhega magar har click bekar (POS item add nahi hoga)",
        "apps/web/middleware.ts mein dev-only 'unsafe-eval' (phase 48.7) lagayein",
      );
    } else if (devMode) {
      ok("CSP dev ke liye theek (hydrate hota hai)");
    } else if (hasEval) {
      warn("production mein bhi 'unsafe-eval' khula hai", "sirf dev ke liye hona chahiye");
    } else {
      ok("CSP production ke liye sakht hai");
    }
  }
}

// ---------------------------------------------------------------- run

lines.push(`Restaurant SaaS doctor — ${new Date().toISOString()}`);
lines.push(`node ${process.version} · ${process.platform} · repo: ${ROOT}`);

const envInfo = checkEnv();
checkFiles();
const db = await checkDatabase(envInfo);
if (db) await checkOrderRpc(db);
await checkApp();

lines.push("");
lines.push("── natija " + "─".repeat(50));
if (failures === 0 && warnings === 0) lines.push("  sab theek 🎉");
else lines.push(`  FAIL: ${failures}   WARN: ${warnings}`);
lines.push("");

console.log(lines.join("\n"));
writeFileSync(join(ROOT, "doctor-report.txt"), lines.join("\n"), "utf8");
console.log(`report likh di: ${join(ROOT, "doctor-report.txt")}`);
process.exit(failures > 0 ? 1 : 0);

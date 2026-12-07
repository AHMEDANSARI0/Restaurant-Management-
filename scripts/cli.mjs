#!/usr/bin/env node
// Phase 49 (M0) — chhota operator CLI. Sirf padhta hai (DB write nahi), is liye safe hai.
//
//   npm run cli -- modules            module registry + plan mapping
//   npm run cli -- service-role       admin-client inventory check
//   npm run cli -- counts             repo ke counters (pages, routes, tests, migrations)
//   npm run cli -- demo               demo tenant ka module state (DB chahiye)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const command = process.argv[2] ?? "help";

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

function walk(dir, filter, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, filter, out);
    else if (filter(entry)) out.push(full);
  }
  return out;
}

const commands = {
  modules() {
    const source = readFileSync(join(ROOT, "apps/web/lib/modules/registry.ts"), "utf8");
    const rows = [...source.matchAll(/\{ code: "([a-z_]+)", name: "([^"]+)", nameUr: "([^"]+)", kind: "([a-z]+)", frozen: (true|false), defaultEnabled: (true|false)/g)];
    console.log(`modules: ${rows.length}\n`);
    console.log("code".padEnd(18), "kind".padEnd(9), "default".padEnd(8), "frozen");
    for (const [, code, name, , kind, frozen, def] of rows) {
      console.log(code.padEnd(18), kind.padEnd(9), def.padEnd(8), frozen === "true" ? "yes" : "-", `(${name})`);
    }
  },
  "service-role"() {
    execFileSync("node", ["scripts/check-service-role.mjs"], { stdio: "inherit", cwd: ROOT });
  },
  counts() {
    const app = join(ROOT, "apps/web/app");
    const pages = walk(app, (n) => n === "page.tsx").length;
    const routes = walk(join(app, "api"), (n) => n === "route.ts").length;
    const tests = walk(join(ROOT, "tests/unit"), (n) => n.endsWith(".test.ts")).length;
    const sqlSuites = walk(join(ROOT, "tests/security"), (n) => n.endsWith(".sql")).length - 1;
    const migrations = walk(join(ROOT, "supabase/migrations"), (n) => n.endsWith(".sql")).length;
    const allowlist = Object.keys(readJson("scripts/service-role-allowlist.json").paths).length;
    console.log(`pages       ${pages}`);
    console.log(`api routes  ${routes}`);
    console.log(`unit files  ${tests}`);
    console.log(`sql suites  ${sqlSuites}`);
    console.log(`migrations  ${migrations}`);
    console.log(`service-role files ${allowlist}`);
  },
  async demo() {
    const { createClient } = await import("@supabase/supabase-js");
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY set nahi (apps/web/.env.local se load karein).");
      process.exit(1);
    }
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data: tenant } = await db.from("tenants").select("id, slug, plan_id").eq("slug", "demo").maybeSingle();
    if (!tenant) {
      console.error("demo tenant nahi mila");
      process.exit(1);
    }
    const { data: modules } = await db.from("modules").select("code, kind, default_enabled").order("sort_order");
    for (const module of modules ?? []) {
      const { data: answer } = await db.rpc("tenant_has_module", { p_tenant: tenant.id, p_module: module.code });
      console.log(`${module.code.padEnd(18)} ${module.kind.padEnd(8)} ${answer ? "ON " : "off"}`);
    }
  },
  help() {
    console.log("npm run cli -- modules | service-role | counts | demo");
  },
};

const handler = commands[command];
if (!handler) {
  commands.help();
  process.exit(command === "help" ? 0 : 1);
}
await handler();

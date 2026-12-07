#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname } from "node:path";

const ROOT = process.cwd();
const WEB = join(ROOT, "apps/web");

function walk(dir, filter, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, filter, out);
    else if (filter(entry)) out.push(full);
  }
  return out;
}

const FROZEN = [/^\/site\//, /^\/t\//, /^\/m\//, /^\/platform/, /^\/admin\/(website|campaigns|reviews|loyalty|reservations|billing)$/];

function routeOf(file) {
  const rel = relative(join(WEB, "app"), file).replace(/\/?page\.tsx$/, "").replace(/\/page\.tsx$/, "");
  const parts = rel.split("/").filter((p) => p && !p.startsWith("("));
  return "/" + parts.join("/");
}

const pages = walk(join(WEB, "app"), (n) => n === "page.tsx").sort();
const actionsFiles = walk(join(WEB, "app"), (n) => n === "actions.ts");
const allTs = walk(join(WEB, "lib"), (n) => n.endsWith(".ts"));
const libIndex = new Map(allTs.map((f) => [f, readFileSync(f, "utf8")]));
const apiRoutes = walk(join(WEB, "app/api"), (n) => n === "route.ts");

function apiPath(file) {
  const rel = relative(join(WEB, "app/api"), file).replace(/\/route\.ts$/, "");
  return "/api/" + rel;
}

const apiMethods = apiRoutes.map((f) => {
  const text = readFileSync(f, "utf8");
  const methods = [...text.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)/g)].map((m) => m[1]);
  return { path: apiPath(f), methods, file: relative(ROOT, f) };
});

const actionIndex = new Map();
for (const file of actionsFiles) {
  const text = readFileSync(file, "utf8");
  const hasUseServer = /["']use server["']/.test(text);
  const names = [...text.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1]);
  actionIndex.set(file, { hasUseServer, names });
}

const testFiles = walk(join(ROOT, "tests"), (n) => n.endsWith(".ts") || n.endsWith(".sql"));
const testText = new Map(testFiles.map((f) => [f, readFileSync(f, "utf8")]));

function testsMentioning(needles) {
  const hits = [];
  for (const [file, text] of testText) {
    if (needles.some((n) => n.length > 3 && text.includes(n))) hits.push(relative(ROOT, file));
  }
  return hits;
}

const rows = [];
for (const file of pages) {
  const text = readFileSync(file, "utf8");
  const route = routeOf(file);
  const dir = dirname(file);

  const tables = [...new Set([...text.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]))];
  const rpc = [...new Set([...text.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]))];
  const actionImports = [];
  const importedFrom = [...text.matchAll(/import \{([^}]+)\} from "\.\/(actions|\.\.\/actions|[^"]*actions)"/g)];
  for (const m of importedFrom) {
    const names = m[1].split(",").map((s) => s.trim().split(" as ")[0]).filter(Boolean);
    actionImports.push(...names);
  }
  const formActions = [...new Set([...text.matchAll(/<form[^>]*action=\{([\w.]+)\}/g)].map((m) => m[1]))];
  const apiCalls = [...new Set([...text.matchAll(/["'`](\/api\/[\w\-/[\]$.]*)/g)].map((m) => m[1].replace(/\$\{[^}]*\}/g, ":id")))];
  const usesTr = (text.match(/\btr\(|\bt\(/g) || []).length;
  const clientComponent = /["']use client["']/.test(text);
  const setsInterval = /setInterval\(/.test(text);
  const realtime = /supabase\.channel\(|\.channel\(/.test(text);

  const libImports = [...new Set([...text.matchAll(/from "(@\/lib\/[^"]+)"/g)].map((m) => m[1]))];
  const loaderCalls = [...new Set([...text.matchAll(/await (get|load|list|fetch|read)[A-Z]\w*\(/g)].map((m) => m[1] + "…"))];
  const ownActions = actionIndex.get(join(dir, "actions.ts")) ?? null;
  const tests = testsMentioning([route.replace(/^\//, ""), ...tables.slice(0, 3), ...rpc.slice(0, 2)]);

  const frozen = FROZEN.some((re) => re.test(route));
  let verdict;
  const hasRead =
    tables.length > 0 || rpc.length > 0 || apiCalls.length > 0 || libImports.length > 0 || loaderCalls.length > 0;
  const hasWrite = formActions.length > 0 || actionImports.length > 0 || (ownActions?.names.length ?? 0) > 0;
  if (frozen) verdict = "FROZEN";
  else if (!hasRead) verdict = "NO-DATA";
  else if (!hasWrite) verdict = "READ-ONLY";
  else if (tests.length === 0) verdict = "NO-TEST-EVIDENCE";
  else verdict = "SERVER-PROVEN";

  rows.push({
    route,
    file: relative(ROOT, file),
    clientComponent,
    tables,
    rpc,
    formActions,
    actionImports,
    ownActions: ownActions ? ownActions.names.length : 0,
    hasUseServer: ownActions?.hasUseServer ?? null,
    apiCalls,
    libImports,
    loaderCalls,
    tests,
    setsInterval,
    realtime,
    usesTr,
    verdict,
  });
}

const summary = rows.reduce((acc, r) => {
  acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
  return acc;
}, {});

writeFileSync(join(ROOT, "docs/audit-surfaces.json"), JSON.stringify({ summary, pages: rows, apiMethods }, null, 2));

const lines = ["# Surface audit (generated)", "", `Pages: ${rows.length} · API routes: ${apiRoutes.length}`, "", "| Verdict | Pages |", "|---|---|"];
for (const [k, v] of Object.entries(summary).sort()) lines.push(`| ${k} | ${v} |`);
lines.push("", "| Route | Data (tables/rpc) | Write paths | API | Tests | Polling | Verdict |", "|---|---|---|---|---|---|---|");
for (const r of rows) {
  const data =
    [...r.tables.map((t) => `t:${t}`), ...r.rpc.map((t) => `rpc:${t}`), ...r.libImports.slice(0, 3)].join(", ") || "—";
  const writes = [...r.formActions, ...r.actionImports].slice(0, 4).join(", ") || "—";
  const api = r.apiCalls.join(", ") || "—";
  lines.push(`| \`${r.route}\` | ${data} | ${writes} | ${api} | ${r.tests.length} | ${r.setsInterval ? "yes" : "—"} | **${r.verdict}** |`);
}
lines.push("", "## API routes and HTTP methods", "", "| Route | Methods |", "|---|---|");
for (const a of apiMethods) lines.push(`| \`${a.path}\` | ${a.methods.join(", ") || "none"} |`);
writeFileSync(join(ROOT, "docs/SURFACES.md"), lines.join("\n"));
console.log(JSON.stringify(summary));
console.log("pages", rows.length, "api", apiRoutes.length);

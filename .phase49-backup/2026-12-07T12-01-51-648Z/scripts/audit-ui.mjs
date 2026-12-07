#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SCAN = ["apps/web/app", "apps/web/components"];
const INTERACTIVE = /<(Button|button|a|Link|input)\b/g;

const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry.endsWith(".tsx")) files.push(full);
  }
}
for (const dir of SCAN) walk(join(ROOT, dir));

function attrsOf(text, start) {
  let i = start;
  let depth = 0;
  let quote = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 2;
      else {
        if (ch === quote) quote = null;
        i += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    else if (ch === ">" && depth === 0) {
      const prev = text[i - 1];
      if (prev !== "=") return text.slice(start, i);
    }
    i += 1;
  }
  return text.slice(start, Math.min(text.length, start + 400));
}

function linkRanges(text) {
  const ranges = [];
  const re = /<(Link|a)\b/g;
  let m;
  while ((m = re.exec(text))) {
    const attrs = attrsOf(text, m.index + 1 + m[1].length);
    if (!/href=(?!"")/.test(attrs)) continue;
    const closeTag = m[1] === "Link" ? "</Link>" : "</a>";
    const close = text.indexOf(closeTag, m.index);
    ranges.push([m.index, close === -1 ? text.length : close]);
  }
  return ranges;
}

function formRanges(text) {
  const ranges = [];
  const re = /<form\b/g;
  let m;
  while ((m = re.exec(text))) {
    const attrs = attrsOf(text, m.index + 5);
    if (!/action=/.test(attrs)) continue;
    const close = text.indexOf("</form>", m.index);
    ranges.push([m.index, close === -1 ? text.length : close]);
  }
  return ranges;
}

const rows = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const rel = relative(ROOT, file);
  const forms = formRanges(text);
  const links = linkRanges(text);
  INTERACTIVE.lastIndex = 0;
  let m;
  while ((m = INTERACTIVE.exec(text))) {
    const tag = m[1];
    const attrs = attrsOf(text, m.index + 1 + tag.length);
    const line = text.slice(0, m.index).split("\n").length;
    if (tag === "input" && !/type="(submit|button)"/.test(attrs)) continue;
    if (/type="hidden"/.test(attrs)) continue;
    const hasOnClick = /\bonClick=/.test(attrs);
    const hasHref = /\bhref=/.test(attrs);
    const hasFormAction = /\bformAction=/.test(attrs);
    const isSubmit = /\btype="submit"/.test(attrs) || (tag === "button" && !/type=/.test(attrs));
    const isButtonType = /\btype="button"/.test(attrs);
    const inForm = forms.some(([a, b]) => m.index >= a && m.index <= b);
    const isAnchor = tag === "a" || tag === "Link";
    const disabledLiteral = /\bdisabled(=\{?true\}?|\s|>)/.test(attrs);

    let status;
    if (hasHref) {
      const stub = /href=(""|""|"#"|"\#"|\{""\}|\{"#"\})/.test(attrs) || /href="#"/.test(attrs);
      status = stub ? "dead-link" : "wired";
    } else if (isAnchor) status = "dead-link";
    else if (hasOnClick || hasFormAction) status = "wired";
    else if (isSubmit) status = "wired";
    else if (isSubmit && inForm) status = "wired";
    else if (links.some(([a, b]) => m.index > a && m.index <= b)) status = "wired";
    else if (isButtonType) status = "dead-button";
    else status = "dead-control";

    rows.push({ file: rel, line, tag, status, disabledLiteral, attrs: attrs.replace(/\s+/g, " ").trim().slice(0, 160) });
  }
}

const fake = [];
for (const file of files) {
  const rel = relative(ROOT, file);
  const text = readFileSync(file, "utf8");
  const patterns = [
    [/onClick=\{\(\)\s*=>\s*\{\s*\}\}/, "empty onClick"],
    [/onClick=\{\(\)\s*=>\s*undefined\}/, "undefined onClick"],
    [/alert\(/, "alert()"],
    [/href="#"/, 'href="#" stub'],
    [/\bTODO\b|\bFIXME\b/, "TODO/FIXME in UI file"],
    [/Coming soon|coming soon|jald aa raha/i, "'coming soon' text"],
  ];
  for (const [re, label] of patterns) {
    const m = text.match(re);
    if (m) fake.push({ file: rel, line: text.slice(0, m.index).split("\n").length, label });
  }
}

const counts = rows.reduce((acc, r) => {
  acc.total += 1;
  acc[r.status] = (acc[r.status] ?? 0) + 1;
  return acc;
}, { total: 0 });

const dead = rows.filter((r) => r.status !== "wired");
const byFile = {};
for (const r of dead) byFile[r.file] = (byFile[r.file] ?? 0) + 1;

const lines = [];
lines.push("# Dead-UI report (generated)");
lines.push("");
lines.push(`Generated: ${new Date().toISOString().slice(0, 10)} · files scanned: ${files.length}`);
lines.push("");
lines.push("## Counts");
lines.push("");
lines.push("| Metric | Value |");
lines.push("|---|---|");
lines.push(`| Interactive elements | ${counts.total} |`);
lines.push(`| Wired (onClick / href / form action / submit) | ${counts.wired ?? 0} |`);
lines.push(`| Dead controls | ${dead.length} |`);
for (const k of ["dead-control", "dead-button", "dead-link"]) if (counts[k]) lines.push(`|  · ${k} | ${counts[k]} |`);
lines.push(`| Fake-behaviour markers | ${fake.length} |`);
lines.push("");
lines.push("## Dead controls by file");
lines.push("");
lines.push("| File | Dead controls |");
lines.push("|---|---|");
Object.entries(byFile)
  .sort((a, b) => b[1] - a[1])
  .forEach(([f, n]) => lines.push(`| \`${f}\` | ${n} |`));
lines.push("");
lines.push("## Detail");
lines.push("");
lines.push("| File:line | Tag | Status | Attributes |");
lines.push("|---|---|---|---|");
for (const r of dead.slice(0, 400)) lines.push(`| \`${r.file}:${r.line}\` | ${r.tag} | ${r.status} | \`${r.attrs.replace(/\|/g, "\\|")}\` |`);
if (dead.length > 400) lines.push(`| … | | | ${dead.length - 400} more |`);
lines.push("");
lines.push("## Fake-behaviour markers");
lines.push("");
lines.push("| File:line | Marker |");
lines.push("|---|---|");
for (const f of fake) lines.push(`| \`${f.file}:${f.line}\` | ${f.label} |`);

writeFileSync(join(ROOT, "docs/DEAD-UI.md"), lines.join("\n"));
writeFileSync(join(ROOT, "docs/dead-ui.json"), JSON.stringify({ counts, dead, fake }, null, 2));
console.log(JSON.stringify(counts));
console.log("fake markers:", fake.length, "| dead:", dead.length, "| files:", files.length);

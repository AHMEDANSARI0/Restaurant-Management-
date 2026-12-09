#!/usr/bin/env node
/**
 * Phase 59 — release notes (git se, haath se nahi).
 *
 *   node scripts/release-notes.mjs                    # v1.0 ki taraf, sab phases
 *   node scripts/release-notes.mjs --since 3f0013d    # us commit ke baad ka
 *   node scripts/release-notes.mjs --out RELEASE.md
 *
 * Kyun script: release notes haath se likhne par bohat jaldi purane ho jate hain.
 * Yahan har commit ka pehla hissa ("Phase 58 — …") phase ban jata hai, aur usi ke
 * neeche us commit ki shaakh (files kitni badlin, tests kitne) aa jati hai.
 *
 * Notes mein **sirf wohi** jata hai jo commit message mein hai — marketing nahi.
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const sinceIndex = args.indexOf("--since");
const since = sinceIndex === -1 ? null : args[sinceIndex + 1];
const outIndex = args.indexOf("--out");
const out = outIndex === -1 ? null : args[outIndex + 1];

function git(command) {
  try {
    return execSync(`git ${command}`, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

const range = since ? `${since}..HEAD` : "HEAD";
const log = git(`log ${range} --pretty=format:%h%x09%ad%x09%s --date=short`);
if (!log) {
  console.error("  git log khali hai — repo root se chalayein.");
  process.exit(1);
}

const lines = log.split("\n").filter(Boolean);
const phases = new Map();

for (const line of lines) {
  const [hash, date, subject] = line.split("\t");
  const match = /^(Phase\s+\d+(?:\.\d+)?)/i.exec(subject ?? "");
  const key = match ? match[1].replace(/\s+/g, " ") : "Other";
  if (!phases.has(key)) phases.set(key, []);
  const changed = git(`show --stat --oneline ${hash}`)
    .split("\n")
    .filter((row) => row.includes("|"))
    .length;
  phases.get(key).push({ hash, date, subject, changed });
}

const order = [...phases.keys()].sort((a, b) => {
  const num = (text) => Number(/(\d+(?:\.\d+)?)/.exec(text)?.[1] ?? 0);
  return num(a) - num(b);
});

const today = new Date().toISOString().slice(0, 10);
const lines_out = [];
lines_out.push(`# Release notes — restaurant POS`);
lines_out.push("");
lines_out.push(`Generated: ${today} · ${lines.length} commits${since ? ` since \`${since}\`` : ""}`);
lines_out.push("");
lines_out.push("Ye file `npm run release:notes` se banti hai — commit messages se, haath se nahi.");
lines_out.push("");

for (const phase of order) {
  const commits = phases.get(phase);
  const files = commits.reduce((sum, commit) => sum + commit.changed, 0);
  lines_out.push(`## ${phase === "Other" ? "Baqi commits" : phase}`);
  lines_out.push("");
  for (const commit of commits) {
    lines_out.push(`- **${commit.date}** \`${commit.hash}\` — ${commit.subject}`);
  }
  lines_out.push("");
  lines_out.push(`_${commits.length} commits · ${files} file changes_`);
  lines_out.push("");
}

lines_out.push("---");
lines_out.push("");
lines_out.push("## Kya is release mein nahi hai (jaan boojh kar)");
lines_out.push("");
lines_out.push("- Payment gateway — owner ka faisla: koi gateway nahi, \"paid\" sirf cash/claim/proof se.");
lines_out.push("- Custom domain — tenant slug/subdomain hi.");
lines_out.push("- Email/SMS bhejna — notifications sirf outbox mein banti hain (koi provider nahi jura).");
lines_out.push("- POS par khata/udhaar button — owner ke kehne par chhora (DB mojood hai).");
lines_out.push("- Urdu item names PDF mein — PDF ka built-in font Urdu nahi likhta (A4 print page par chalti hai).");
lines_out.push("");

const text = lines_out.join("\n");
if (out) {
  writeFileSync(out, text, "utf8");
  console.log(`  likha gaya: ${out} (${order.length} phases, ${lines.length} commits)`);
} else {
  console.log(text);
}

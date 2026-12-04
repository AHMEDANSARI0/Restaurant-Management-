#!/usr/bin/env node
/**
 * Phase 37 — roz ka backup: aik archive, purane hata kar, cloud par bhi.
 *
 *   node scripts/backup-daily.mjs                    # aik dafa (Task Scheduler isi ko bulata hai)
 *   node scripts/backup-daily.mjs --retention 30     # 30 copy rakhein
 *   node scripts/backup-daily.mjs --no-upload        # sirf disk par
 *   node scripts/backup-daily.mjs --tenant demo      # sirf aik tenant
 *
 * Kya karta hai:
 *   1. `backup.mjs` wala poora data utarta hai (JSON per table)
 *   2. Sab kuch **aik** `.json.gz` archive mein (aasan copy/upload)
 *   3. Purane archive `--retention` se zyada ho jayein to delete
 *   4. Supabase Storage (bucket `backups`) par upload — free plan par bhi
 *   5. `backups/index.json` — kis din kitne rows, kitne bytes, upload hua ya nahi
 *
 * `npm run autostart install` ise roz khud chalata hai.
 */

import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readEnv, runBackup, sha256 } from "./backup.mjs";

const DEFAULT_OUT = "backups";
const DEFAULT_BUCKET = process.env.BACKUP_BUCKET || "backups";
const KEEP_ALWAYS = 1; // kam se kam aik archive to rahe

function parseArgs(argv) {
  const args = {
    out: DEFAULT_OUT,
    retention: 14,
    tenant: null,
    upload: true,
    bucket: DEFAULT_BUCKET,
    quiet: false,
  };

  for (let index = 2; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--out") args.out = argv[index + 1];
    else if (flag === "--retention") args.retention = Math.max(KEEP_ALWAYS, Number(argv[index + 1]) || 14);
    else if (flag === "--tenant") args.tenant = argv[index + 1];
    else if (flag === "--bucket") args.bucket = argv[index + 1];
    else if (flag === "--no-upload") args.upload = false;
    else if (flag === "--quiet") args.quiet = true;
  }

  return args;
}

/** Ek folder ke saare .json files → aik object. */
export async function collectTables(dir) {
  const files = (await readdir(dir)).filter((file) => file.endsWith(".json") && file !== "manifest.json");
  const tables = {};

  for (const file of files.sort()) {
    const name = file.replace(/\.json$/, "");
    tables[name] = JSON.parse(await readFile(join(dir, file), "utf8"));
  }

  return tables;
}

/** Sab tables → gzip buffer (aik hi archive). */
export function packArchive({ tables, meta }) {
  const payload = JSON.stringify({ meta, tables });
  return gzipSync(Buffer.from(payload, "utf8"), { level: 9 });
}

export function archiveName(stamp) {
  return `backup-${stamp}.json.gz`;
}

/** Purane archive — sirf `retention` taaza rakhein. */
export async function pruneArchives(dir, retention) {
  const files = (await readdir(dir)).filter((file) => /^backup-.+\.json\.gz$/.test(file)).sort();
  const excess = files.length - Math.max(KEEP_ALWAYS, retention);
  const removed = [];

  for (let index = 0; index < excess; index += 1) {
    await rm(join(dir, files[index]), { force: true });
    removed.push(files[index]);
  }

  return { kept: files.length - removed.length, removed };
}

/** index.json — chhota ledger, admin page isi ko padhta hai. */
export async function readIndex(dir) {
  try {
    return JSON.parse(await readFile(join(dir, "index.json"), "utf8"));
  } catch {
    return { updatedAt: null, runs: [] };
  }
}

export async function writeIndex(dir, index) {
  const trimmed = { ...index, runs: index.runs.slice(-60) };
  await writeFile(join(dir, "index.json"), JSON.stringify(trimmed, null, 2), "utf8");
  return trimmed;
}

/** Supabase Storage par upload (koi dependency nahi — sirf fetch). */
export async function uploadArchive({ url, key, bucket, name, body }) {
  const endpoint = `${url.replace(/\/$/, "")}/storage/v1/object/${bucket}/${name}`;

  const put = () =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/gzip",
        "x-upsert": "true",
      },
      body,
    });

  let response = await put();

  // bucket pehli dafa mojood nahi hota — bana kar dobara koshish
  if (!response.ok && response.status === 400) {
    const text = await response.clone().text();
    if (/bucket/i.test(text)) {
      await fetch(`${url.replace(/\/$/, "")}/storage/v1/bucket`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ id: bucket, name: bucket, public: false }),
      }).catch(() => null);
      response = await put();
    }
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`upload failed (${response.status}) ${detail.slice(0, 120)}`);
  }

  return { bucket, name };
}

export async function main(argv = process.argv, deps = {}) {
  const args = parseArgs(argv);
  const out = resolve(process.cwd(), args.out);
  const log = (line) => {
    if (!args.quiet) process.stdout.write(`${line}\n`);
  };

  const env = deps.env ?? (await readEnv());
  if (!env.url || !env.key) {
    console.error("✗ Supabase URL / service role key nahi mile (apps/web/.env.local dekhein).");
    return 1;
  }

  await mkdir(out, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  log(`\nBackup ${stamp}`);

  const backup = await (deps.runBackup ?? runBackup)({
    tenant: args.tenant,
    out: join(out, "raw"),
    quiet: true,
  });

  const tables = await collectTables(backup.dir);
  const body = packArchive({
    tables,
    meta: { createdAt: new Date().toISOString(), tenant: args.tenant, rows: backup.total },
  });

  const name = archiveName(stamp);
  const path = join(out, name);
  await writeFile(path, body);

  const sizeBytes = body.length;
  const checksum = createHash("sha256").update(tables ? JSON.stringify(Object.keys(tables)) : "").digest("hex").slice(0, 16);
  log(`  ${name}  ${(sizeBytes / 1024).toFixed(0)} KB  ${backup.total} rows`);

  // beech ka raw folder ab zaroori nahi (archive mein sab kuch hai)
  await rm(join(out, "raw"), { recursive: true, force: true });

  let upload = null;
  let uploadError = null;

  if (args.upload) {
    try {
      upload = await (deps.uploadArchive ?? uploadArchive)({
        url: env.url,
        key: env.key,
        bucket: args.bucket,
        name,
        body,
      });
      log(`  cloud      ${args.bucket}/${name}`);
    } catch (error) {
      uploadError = error instanceof Error ? error.message : String(error);
      log(`  cloud      ✗ ${uploadError}`);
    }
  } else {
    log("  cloud      skip (--no-upload)");
  }

  const pruned = await pruneArchives(out, args.retention);
  if (pruned.removed.length > 0) log(`  purane     ${pruned.removed.length} archive hata diye`);

  const index = await readIndex(out);
  index.updatedAt = new Date().toISOString();
  index.runs = [
    ...(index.runs ?? []),
    {
      stamp,
      archive: name,
      rows: backup.total,
      tables: Object.keys(tables).length,
      bytes: sizeBytes,
      checksum,
      uploaded: Boolean(upload),
      uploadError,
      at: new Date().toISOString(),
    },
  ];
  await writeIndex(out, index);

  log("\n✓ backup mukammal\n");
  return uploadError && args.upload ? 2 : 0;
}

if (process.argv[1]?.endsWith("backup-daily.mjs")) {
  process.exitCode = await main();
}

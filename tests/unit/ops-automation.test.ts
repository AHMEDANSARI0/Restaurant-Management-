import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  archiveName,
  collectTables,
  main as backupMain,
  packArchive,
  pruneArchives,
  readIndex,
  writeIndex,
} from "../../scripts/backup-daily.mjs";
import {
  launchdPlist,
  parseArgs as autostartArgs,
  quoteWindows,
  systemdTimer,
  systemdUnit,
  wrapperScript,
} from "../../scripts/autostart.mjs";
import { normalizePhone, orderMessage, waLink, helpMessage } from "../../apps/web/lib/whatsapp/messages";
import { agoText, loadBackupStatus } from "../../apps/web/lib/backup/status";

/**
 * Phase 37 — rozmarra ka kaam khud chale.
 *
 *   * backup: aik archive, purane hata kar, cloud par bhi
 *   * autostart: Windows Task Scheduler / systemd / launchd
 *   * WhatsApp: number saaf karna, message banana
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

let tmp = "";

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phase37-"));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("backup: aik archive", () => {
  it("tables ko aik JSON mein jorta hai aur gzip karta hai", async () => {
    const dir = path.join(tmp, "raw1");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "orders.json"), JSON.stringify([{ id: "o1" }]));
    fs.writeFileSync(path.join(dir, "tenants.json"), JSON.stringify([{ id: "t1" }]));
    fs.writeFileSync(path.join(dir, "manifest.json"), "{}");

    const tables = await collectTables(dir);
    expect(Object.keys(tables)).toEqual(["orders", "tenants"]);

    const packed = packArchive({ tables, meta: { rows: 2 } });
    expect(packed.length).toBeGreaterThan(10);

    const unzipped = JSON.parse(
      (await import("node:zlib")).gunzipSync(packed).toString("utf8"),
    ) as { meta: { rows: number }; tables: Record<string, unknown[]> };
    expect(unzipped.meta.rows).toBe(2);
    expect(unzipped.tables.orders).toHaveLength(1);
  });

  it("archive ka naam tareekh ke saath", () => {
    expect(archiveName("2026-12-01T02-00-00")).toBe("backup-2026-12-01T02-00-00.json.gz");
  });

  it("purane archive retention se zyada ho jayein to delete", async () => {
    const dir = path.join(tmp, "archives");
    fs.mkdirSync(dir, { recursive: true });
    for (const stamp of ["01", "02", "03", "04"]) {
      fs.writeFileSync(path.join(dir, archiveName(`2026-12-${stamp}`)), "x");
    }

    const result = await pruneArchives(dir, 2);
    expect(result.removed).toHaveLength(2);
    expect(result.kept).toBe(2);
    expect(fs.readdirSync(dir).sort()).toEqual([
      archiveName("2026-12-03"),
      archiveName("2026-12-04"),
    ]);
  });

  it("index.json — aakhri 60 runs, purane nahi", async () => {
    const dir = path.join(tmp, "index");
    fs.mkdirSync(dir, { recursive: true });

    const runs = Array.from({ length: 65 }, (_, index) => ({ stamp: `s${index}` }));
    await writeIndex(dir, { updatedAt: "x", runs });

    const index = await readIndex(dir);
    expect(index.runs).toHaveLength(60);
    expect(index.runs[59].stamp).toBe("s64");
  });

  it("index na ho to khali (crash nahi)", async () => {
    const index = await readIndex(path.join(tmp, "nope"));
    expect(index.runs).toEqual([]);
  });

  it("poora run: archive banta hai, cloud par jata hai, index likhta hai", async () => {
    const out = path.join(tmp, "run");
    const uploads: string[] = [];

    const code = await backupMain(
      ["node", "backup-daily.mjs", "--out", out, "--retention", "3"],
      {
        env: { url: "https://example.supabase.co", key: "service-key" },
        runBackup: async ({ out: rawOut }: { out: string }) => {
          fs.mkdirSync(rawOut, { recursive: true });
          fs.writeFileSync(path.join(rawOut, "orders.json"), JSON.stringify([{ id: "o1" }]));
          return { dir: rawOut, total: 1, manifest: {} };
        },
        uploadArchive: async ({
          bucket,
          name,
          body,
        }: {
          bucket: string;
          name: string;
          body: Buffer;
        }) => {
          expect(body.length).toBeGreaterThan(0);
          uploads.push(`${bucket}/${name}`);
          return { bucket, name };
        },
      },
    );

    expect(code).toBe(0);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].startsWith("backups/backup-")).toBe(true);

    const archives = fs.readdirSync(out).filter((file) => file.endsWith(".json.gz"));
    expect(archives).toHaveLength(1);

    // beech ka raw folder saaf ho jata hai
    expect(fs.existsSync(path.join(out, "raw"))).toBe(false);

    const index = await readIndex(out);
    expect(index.runs).toHaveLength(1);
    expect(index.runs[0].uploaded).toBe(true);
    expect(index.runs[0].rows).toBe(1);
  });

  it("cloud fail ho to backup phir bhi disk par rehta hai", async () => {
    const out = path.join(tmp, "run-fail");
    const code = await backupMain(["node", "x", "--out", out], {
      env: { url: "https://example.supabase.co", key: "k" },
      runBackup: async ({ out: rawOut }: { out: string }) => {
        fs.mkdirSync(rawOut, { recursive: true });
        fs.writeFileSync(path.join(rawOut, "orders.json"), "[]");
        return { dir: rawOut, total: 0, manifest: {} };
      },
      uploadArchive: async () => {
        throw new Error("upload failed (403)");
      },
    });

    expect(code).toBe(2);
    const index = await readIndex(out);
    expect(index.runs[0].uploaded).toBe(false);
    expect(index.runs[0].uploadError).toContain("403");
    expect(fs.readdirSync(out).some((file) => file.endsWith(".json.gz"))).toBe(true);
  });

  it("env na mile to saaf error (exit 1)", async () => {
    const code = await backupMain(["node", "x", "--out", path.join(tmp, "noenv")], {
      env: { url: undefined, key: undefined },
    });
    expect(code).toBe(1);
  });
});

describe("agent auto-start", () => {
  it("Windows wrapper .cmd banta hai (spaces safe)", () => {
    const script = wrapperScript({ script: "print-agent.mjs", extra: ["--port", "17777"], log: "print-agent.log" });
    expect(script).toContain("@echo off");
    expect(script).toContain("scripts");
    expect(script).toContain(">>");
    expect(quoteWindows('C:\\Program Files\\x')).toBe('"C:\\Program Files\\x"');
    expect(script.split("\r\n").length).toBeGreaterThan(3);
  });

  it("systemd service restart karti hai, timer roz chalta hai", () => {
    const service = systemdUnit({
      description: "agent",
      execArgs: ["/usr/bin/node", "/repo/scripts/print-agent.mjs"],
      workDir: "/repo",
      keepAlive: true,
    });
    expect(service).toContain("Restart=always");
    expect(service).toContain("ExecStart=/usr/bin/node /repo/scripts/print-agent.mjs");

    const timer = systemdTimer({ description: "backup", time: "02:30" });
    expect(timer).toContain("OnCalendar=*-*-* 02:30:00");
    expect(timer).toContain("Persistent=true");
  });

  it("launchd plist — KeepAlive aur waqt", () => {
    const plist = launchdPlist({
      label: "com.restaurant.backup",
      script: "backup-daily.mjs",
      workDir: "/repo",
      hour: 2,
      minute: 15,
    });
    expect(plist).toContain("<string>com.restaurant.backup</string>");
    expect(plist).toContain("<key>Hour</key><integer>2</integer>");
    expect(plist).toContain("<key>Minute</key><integer>15</integer>");
    expect(plist).not.toContain("<key>KeepAlive</key>");
  });

  it("install ke waqt printer aur waqt le sakte hain", () => {
    const args = autostartArgs([
      "node",
      "autostart.mjs",
      "install",
      "--printer",
      "192.168.1.50:9100",
      "--backup-time",
      "03:15",
      "--retention",
      "30",
    ]);
    expect(args.command).toBe("install");
    expect(args.printer).toBe("192.168.1.50:9100");
    expect(args.backupTime).toBe("03:15");
    expect(args.retention).toBe("30");
  });

  it("teen platform ke raste mojood hain", () => {
    const script = read("scripts/autostart.mjs");
    expect(script).toContain("schtasks");
    expect(script).toContain("systemctl");
    expect(script).toContain("launchctl");
    expect(read("package.json")).toContain('"autostart"');
  });
});

describe("backup ki halat (dashboard)", () => {
  it("index na ho to never + stale", async () => {
    process.env.BACKUP_DIR = path.join(tmp, "nothing");
    const status = await loadBackupStatus();
    expect(status.never).toBe(true);
    expect(status.stale).toBe(true);
  });

  it("taaza backup theek, 36 ghante se purana stale", async () => {
    const dir = path.join(tmp, "status");
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date("2026-12-01T12:00:00.000Z");
    fs.writeFileSync(
      path.join(dir, "index.json"),
      JSON.stringify({
        runs: [
          { stamp: "a", archive: "a", rows: 10, tables: 5, bytes: 100, uploaded: true, at: "2026-12-01T09:00:00.000Z" },
        ],
      }),
    );

    process.env.BACKUP_DIR = dir;
    const fresh = await loadBackupStatus(now);
    expect(fresh.never).toBe(false);
    expect(fresh.hoursAgo).toBe(3);
    expect(fresh.stale).toBe(false);
    expect(fresh.cloudOk).toBe(true);

    const old = await loadBackupStatus(new Date("2026-12-03T12:00:00.000Z"));
    expect(old.stale).toBe(true);
  });

  it("agoText saaf shakl mein", () => {
    expect(agoText(0.2)).toBe("now");
    expect(agoText(5)).toBe("5h");
    expect(agoText(50)).toBe("2d");
    expect(agoText(null)).toBe("—");
  });
});

describe("WhatsApp", () => {
  it("Pakistan ke number saaf hote hain", () => {
    expect(normalizePhone("0300 1234567")).toBe("923001234567");
    expect(normalizePhone("+92 300 1234567")).toBe("923001234567");
    expect(normalizePhone("00923001234567")).toBe("923001234567");
    expect(normalizePhone("3001234567")).toBe("923001234567");
  });

  it("ghalat number par null (galat link nahi banta)", () => {
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("hello")).toBeNull();
    expect(waLink("nope", "x")).toBeNull();
  });

  it("wa.me link — text encode hota hai", () => {
    const link = waLink("03001234567", "Order #12 — ready");
    expect(link).toContain("https://wa.me/923001234567?text=");
    expect(link).toContain("%23"); // #
  });

  it("order ka message: number, halat, total aur track link", () => {
    const message = orderMessage({
      orderNumber: 104,
      status: "out_for_delivery",
      totalMinor: 102414,
      baseUrl: "https://pos.example.com",
      trackToken: "a".repeat(32),
    });

    expect(message).toContain("Order #104");
    expect(message).toContain("Out for delivery");
    expect(message).toContain("Rs 1,024.14");
    expect(message).toContain("https://pos.example.com/rider/");
  });

  it("Urdu message (UI ke baghair, customer ke liye)", () => {
    const message = orderMessage({
      orderNumber: 7,
      status: "delivered",
      totalMinor: 50000,
      baseUrl: "https://x.com",
      locale: "ur",
    });
    expect(message).toContain("آرڈر #7");
    expect(message).toContain("نوش فرمائیں");
  });

  it("bot ka jawab — menu link aur status ka tareeqa", () => {
    const text = helpMessage("https://pos.example.com/");
    expect(text).toContain("https://pos.example.com/m");
    expect(text).toContain("status");
  });

  it("webhook Meta ka challenge lafzi tor par wapas deta hai", () => {
    const route = read("apps/web/app/api/whatsapp/webhook/route.ts");
    expect(route).toContain("hub.challenge");
    expect(route).toContain("WHATSAPP_VERIFY_TOKEN");
    expect(route).toContain("enqueueNotification"); // jawab outbox se jata hai
  });
});

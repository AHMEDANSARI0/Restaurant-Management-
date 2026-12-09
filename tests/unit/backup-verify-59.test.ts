import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { REQUIRED_TABLES, verifyBackupDir } from "../../scripts/backup-verify.mjs";

/**
 * Phase 59 — backup ka restore-proof.
 *
 * Daawa: "backup padha ja sakta hai aur checksum milta hai". Yahan asli files
 * bana kar wo daawa **tor kar** dekha jata hai — manifest se file badal dein to
 * verify ko pakadna chahiye.
 */

const dirs: string[] = [];

function makeBackup(overrides: { breakChecksum?: boolean; dropTable?: string; leakPin?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "backup-59-"));
  dirs.push(dir);

  const tables: Record<string, Array<Record<string, unknown>>> = {
    tenants: [{ id: "t1", name: "Karahi House" }],
    branches: [{ id: "b1", name: "Gulshan" }],
    menu_items: [{ id: "m1", name: "Chicken Karahi" }],
    orders: [{ id: "o1", total_minor: 125000 }],
  };

  if (overrides.leakPin) tables.orders = [{ id: "o1", pin_hash: "abc123" }];
  if (overrides.dropTable) delete tables[overrides.dropTable];

  const manifest: Record<string, unknown> = { createdAt: "2026-12-01T00:00:00.000Z", tenant: "demo", tables: {} };
  for (const [name, rows] of Object.entries(tables)) {
    let text = JSON.stringify(rows);
    if (overrides.breakChecksum && name === "orders") text = JSON.stringify([{ id: "o1", total_minor: 999 }]);
    writeFileSync(join(dir, `${name}.json`), text, "utf8");
    (manifest.tables as Record<string, unknown>)[name] = {
      rows: rows.length,
      sha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    };
  }

  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("verifyBackupDir", () => {
  it("theek backup pass hota hai aur row count batata hai", () => {
    const dir = makeBackup();
    const result = verifyBackupDir(dir);
    expect(result.problems).toEqual([]);
    expect(result.verified).toBe(4);
    expect(result.rows).toBe(4);
    expect(result.notes.join(" ")).toContain("docs/RESTORE.md");
  });

  it("file badal jaye to checksum pakad leta hai (khamoshi se pass nahi)", () => {
    const result = verifyBackupDir(makeBackup({ breakChecksum: true }));
    expect(result.problems.join(" ")).toContain("sha256");
  });

  it("zaroori table ghayab ho to fail karta hai", () => {
    const result = verifyBackupDir(makeBackup({ dropTable: "orders" }));
    expect(result.problems.join(" ")).toContain("orders");
    for (const table of REQUIRED_TABLES) {
      expect(typeof table).toBe("string");
    }
  });

  it("plain pin_hash backup mein mile to fail (redact nahi hua)", () => {
    const result = verifyBackupDir(makeBackup({ leakPin: true }));
    expect(result.problems.join(" ")).toContain("pin_hash");
  });

  it("manifest ghayab ho to saaf masla deta hai", () => {
    const dir = makeBackup();
    unlinkSync(join(dir, "manifest.json"));
    const result = verifyBackupDir(dir);
    expect(result.problems.join(" ")).toContain("manifest.json");
  });

  it("manifest toota hua JSON ho to crash nahi karta", () => {
    const dir = makeBackup();
    writeFileSync(join(dir, "manifest.json"), "{ not json", "utf8");
    const result = verifyBackupDir(dir);
    expect(result.problems.join(" ")).toContain("padha nahi ja saka");
  });
});

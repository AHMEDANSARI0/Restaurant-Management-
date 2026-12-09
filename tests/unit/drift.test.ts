import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Phase 52.1 — "adhi nayi adhi purani" repo ka pehra.
 *
 * Phase 52 par client ke repo mein `lib/pos/waiter.ts` aur `lib/kds/data.ts` purani
 * reh gayi thin jabke unke components naye the — tsc 27 errors. Ab har phase ke baad
 * `scripts/file-hashes.json` taza hoti hai aur yeh test batata hai kaun si file chhoot gayi.
 */

const ROOT = path.resolve(__dirname, "../..");
const MANIFEST = path.join(ROOT, "scripts/file-hashes.json");

function hash(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
}

describe("file hashes — patcher drift ka pehra", () => {
  it("manifest mojood hai aur poora hai", () => {
    expect(fs.existsSync(MANIFEST)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as { count: number; files: Record<string, string> };
    expect(manifest.count).toBe(Object.keys(manifest.files).length);
    expect(manifest.count).toBeGreaterThan(400);
  });

  it("manifest ki har file disk par mojood hai aur wahi content rakhti hai", () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as { files: Record<string, string> };
    const missing: string[] = [];
    const changed: string[] = [];

    for (const [relative, expected] of Object.entries(manifest.files)) {
      const absolute = path.join(ROOT, relative);
      if (!fs.existsSync(absolute)) {
        missing.push(relative);
        continue;
      }
      if (hash(absolute) !== expected) changed.push(relative);
    }

    expect(missing, `missing: ${missing.join(", ")}`).toEqual([]);
    expect(changed, `changed: ${changed.join(", ")}`).toEqual([]);
  });

  it("drift check ke tools aur npm scripts mojood hain", () => {
    expect(fs.existsSync(path.join(ROOT, "scripts/make-hashes.mjs"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "scripts/check-drift.mjs"))).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["check:drift"]).toBe("node scripts/check-drift.mjs");
    expect(pkg.scripts["hashes:make"]).toBe("node scripts/make-hashes.mjs");
  });

  it("patchers manifest ko chhorte nahi — hash tool khud sync rehta hai", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts/make-hashes.mjs"), "utf8");
    expect(source).toContain("git ls-files");
    expect(source).toContain("file-hashes.json");
  });
});

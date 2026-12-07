import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareAllowlist, scanServiceRoleUsage } from "../../scripts/lib/service-role-scan.mjs";

const ROOT = join(__dirname, "..", "..");

type Allowlist = { paths: Record<string, string> };

function allowlist(): Allowlist {
  return JSON.parse(readFileSync(join(ROOT, "scripts/service-role-allowlist.json"), "utf8")) as Allowlist;
}

describe("service-role inventory", () => {
  it("admin client use karne wali har file allowlist mein reason ke sath hai", () => {
    const actual = scanServiceRoleUsage(ROOT);
    const { unlisted } = compareAllowlist(actual, allowlist().paths);
    expect(unlisted, `bina allowlist: ${unlisted.join(", ")}`).toEqual([]);
  });

  it("allowlist mein koi purani (stale) entry nahi", () => {
    const actual = scanServiceRoleUsage(ROOT);
    const { stale } = compareAllowlist(actual, allowlist().paths);
    expect(stale, `stale entries: ${stale.join(", ")}`).toEqual([]);
  });

  it("har entry ka reason khaali nahi", () => {
    const paths = allowlist().paths;
    for (const [file, reason] of Object.entries(paths)) {
      expect(reason.length, `${file} ka reason khaali hai`).toBeGreaterThan(10);
    }
  });

  it("naya file bina allowlist ke pakda jata hai", () => {
    const actual = [...scanServiceRoleUsage(ROOT), "apps/web/lib/naya/hack.ts"];
    const { unlisted } = compareAllowlist(actual, allowlist().paths);
    expect(unlisted).toEqual(["apps/web/lib/naya/hack.ts"]);
  });
});

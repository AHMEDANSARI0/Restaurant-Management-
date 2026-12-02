import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  auditTone,
  describeAuditAction,
  formatAuditTime,
  knownActions,
} from "../../apps/web/lib/audit/data";
import { judge, percentile, summarize, THRESHOLDS } from "../../scripts/load-stats.mjs";
import { TABLES } from "../../scripts/backup.mjs";

/**
 * Phase 21 — hardening: audit trail, bhaari endpoints par limit, backup/restore,
 * aur load test ke numbers.
 */

const REPO = path.resolve(__dirname, "../..");
const WEB = path.join(REPO, "apps/web");
const ui = JSON.parse(fs.readFileSync(path.join(WEB, "messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("audit trail — kaun ne kya badla", () => {
  it("har action code ka saaf matlab hai", () => {
    expect(describeAuditAction("menu.item_updated")).toBe("Menu item changed");
    expect(describeAuditAction("refund.recorded")).toBe("Money refunded");
    expect(describeAuditAction("staff.pin_login")).toBe("Staff logged in with PIN");
  });

  it("naya anjaan action bhi parhne layak dikhta hai (crash nahi)", () => {
    expect(describeAuditAction("reports.new_thing")).toBe("Reports new thing");
    expect(describeAuditAction("weird")).toBe("Weird");
  });

  it("app mein jo bhi action likha jata hai wo list mein hai", () => {
    const files = [...walk(path.join(WEB, "app")), ...walk(path.join(WEB, "lib"))];
    const used = new Set<string>();
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(/action: "([a-z]+\.[a-z_]+)"/g)) used.add(match[1]);
    }
    const known = new Set(knownActions());
    const missing = [...used].filter((action) => !known.has(action));
    expect(missing, `in actions ka label add karein: ${missing.join(", ")}`).toEqual([]);
  });

  it("har label dictionary mein en + ur ke saath hai", () => {
    const missing: string[] = [];
    for (const action of knownActions()) {
      const label = describeAuditAction(action);
      if (!ui[label]?.en || !ui[label]?.ur) missing.push(label);
    }
    expect(missing).toEqual([]);
  });

  it("paisa, menu, staff aur order alag alag pehchane jate hain", () => {
    expect(auditTone("payment.recorded")).toBe("money");
    expect(auditTone("day.closed")).toBe("money");
    expect(auditTone("menu.item_created")).toBe("menu");
    expect(auditTone("staff.create")).toBe("staff");
    expect(auditTone("order.created")).toBe("order");
    expect(auditTone("settings.publish")).toBe("other");
  });

  it("waqt saaf format mein aata hai", () => {
    expect(formatAuditTime("2026-12-01T09:05:00.000Z")).toMatch(/^2026-12-01 \d{2}:\d{2}$/);
    expect(formatAuditTime("not-a-date")).toBe("not-a-date");
  });

  it("page sirf apne tenant ka data padhta hai aur limit bandhi hui hai", () => {
    const data = fs.readFileSync(path.join(WEB, "lib/audit/data.ts"), "utf8");
    expect(data).toContain('.eq("tenant_id", tenantId)');
    expect(data).toContain("Math.min(Math.max(options.limit ?? 100, 1), 300)");
    expect(data).toContain('.order("created_at", { ascending: false })');
  });

  it("audit page nav mein hai aur PageIntro ke saath", () => {
    const nav = fs.readFileSync(path.join(WEB, "lib/nav/admin-nav.ts"), "utf8");
    expect(nav).toContain('href: "/admin/audit"');
    const page = fs.readFileSync(path.join(WEB, "app/(admin)/admin/audit/page.tsx"), "utf8");
    expect(page).toContain("<PageIntro icon=\"history\"");
    expect(page).toContain("loadAuditLog(scope.tenantId");
  });
});

describe("bhaari endpoints par limit", () => {
  const ROUTES = [
    { file: "app/api/admin/export/route.ts", key: "export:" },
    { file: "app/api/admin/reports/export/route.ts", key: "reports-export:" },
    { file: "app/api/admin/import/parse/route.ts", key: "import-parse:" },
    { file: "app/api/campaigns/dispatch/route.ts", key: "dispatch:" },
  ];

  it("chaaron routes limit lagate hain aur 429 + retry-after dete hain", () => {
    for (const route of ROUTES) {
      const source = fs.readFileSync(path.join(WEB, route.file), "utf8");
      expect(source, route.file).toContain("enforceLimit(");
      expect(source, route.file).toContain(route.key);
      expect(source, route.file).toContain("status: 429");
      expect(source, route.file).toContain("limitHeaders(limited.retryAfterSeconds)");
    }
  });

  it("limit auth ke baad lagti hai (bina login koi limit count na ho)", () => {
    for (const route of ROUTES) {
      const source = fs.readFileSync(path.join(WEB, route.file), "utf8");
      const auth = source.indexOf("unauthorized");
      const limit = source.indexOf("enforceLimit(");
      expect(auth).toBeGreaterThan(-1);
      expect(limit).toBeGreaterThan(auth === -1 ? 0 : auth - 1);
    }
  });

  it("limit helper ek hi jagah se jawab deta hai", () => {
    const helper = fs.readFileSync(path.join(WEB, "lib/api/limit.ts"), "utf8");
    expect(helper).toContain("export async function enforceLimit");
    expect(helper).toContain("export function limitHeaders");
    expect(helper).toContain("Math.max(1,");
  });
});

describe("backup script", () => {
  it("zaroori tables list mein hain", () => {
    const names = TABLES.map((table) => table.name);
    for (const table of ["tenants", "branches", "profiles", "orders", "order_items", "payments", "customers", "audit_log"]) {
      expect(names, table).toContain(table);
    }
  });

  it("sensitive fields redact hote hain", () => {
    const profiles = TABLES.find((table) => table.name === "profiles");
    const audit = TABLES.find((table) => table.name === "audit_log");
    expect(profiles?.redact).toContain("pin_hash");
    expect(audit?.redact).toEqual(["ip", "user_agent"]);
  });

  it("tenant wale tables par tenant column hai", () => {
    for (const table of TABLES) {
      if (table.name === "tenants") expect(table.tenantColumn).toBeNull();
      else expect(table.tenantColumn, table.name).toBe("tenant_id");
    }
  });

  it("script sirf padhta hai — koi delete/update nahi", () => {
    const source = fs.readFileSync(path.join(REPO, "scripts/backup.mjs"), "utf8");
    expect(source).not.toMatch(/\.from\([^)]*\)\s*\.delete\(/);
    expect(source).not.toMatch(/\.from\([^)]*\)\s*\.update\(/);
    expect(source).not.toMatch(/\.from\([^)]*\)\s*\.insert\(/);
    expect(source).toContain(".range(from, from + PAGE_SIZE - 1)");
  });

  it("manifest mein row count aur checksum jata hai", () => {
    const source = fs.readFileSync(path.join(REPO, "scripts/backup.mjs"), "utf8");
    expect(source).toContain("sha256(json)");
    expect(source).toContain("manifest.json");
  });

  it("npm run backup mojood hai", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8"));
    expect(pkg.scripts.backup).toContain("scripts/backup.mjs");
    expect(pkg.scripts["load:test"]).toContain("scripts/load-test.mjs");
  });
});

describe("restore runbook", () => {
  const doc = fs.readFileSync(path.join(REPO, "docs/RESTORE.md"), "utf8");

  it("backup, restore order, jaanch aur RPO/RTO sab likha hai", () => {
    expect(doc).toContain("npm run backup");
    expect(doc).toContain("Import order");
    expect(doc).toMatch(/RPO/);
    expect(doc).toMatch(/RTO/);
    expect(doc).toContain("Audit log");
  });

  it("restore se pehle backup lene ki hidayat hai", () => {
    expect(doc.toLowerCase()).toContain("backup liye baghair");
  });
});

describe("load test ke numbers", () => {
  it("percentiles sahi nikalte hain", () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(sorted, 50)).toBe(5);
    expect(percentile(sorted, 95)).toBe(10);
    expect(percentile([], 95)).toBe(0);
  });

  it("summary RPS, error rate aur p95 deta hai", () => {
    const summary = summarize(
      [
        { ok: true, ms: 100 },
        { ok: true, ms: 200 },
        { ok: false, ms: 900 },
      ],
      { windowMs: 3000 },
    );
    expect(summary.rps).toBeCloseTo(1);
    expect(summary.errorRate).toBeCloseTo(1 / 3);
    expect(summary.p95).toBe(900);
  });

  it("thresholds saaf hain aur fail par problem batate hain", () => {
    expect(THRESHOLDS.p95Ms).toBe(800);
    expect(judge({ p95: 200, errorRate: 0 }).pass).toBe(true);
    const failing = judge({ p95: 2000, errorRate: 0.2 });
    expect(failing.pass).toBe(false);
    expect(failing.problems.length).toBe(2);
  });

  it("load script bina dependency fetch se chalta hai", () => {
    const source = fs.readFileSync(path.join(REPO, "scripts/load-test.mjs"), "utf8");
    expect(source).toContain("fetch(");
    expect(source).toContain("--concurrency");
    expect(source).not.toMatch(/from "(k6|autocannon|artillery)"/);
  });
});

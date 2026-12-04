import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0038_table_qr_w3.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const TABLE_PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(table)/t/[token]/page.tsx"), "utf8");
const SESSION_ROUTE = fs.readFileSync(path.join(ROOT, "apps/web/app/api/public/session/route.ts"), "utf8");
const OLD_M = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/m/[token]/page.tsx"), "utf8");

const TENANT = "11111111-1111-1111-1111-111111111111";
const BRANCH = "22222222-2222-2222-2222-222222222222";
const TABLE = "33333333-3333-3333-3333-333333333333";

type SignModule = typeof import("../../apps/web/lib/qr/sign");
type Sign = typeof import("../../apps/web/lib/qr/sign");
let sign: SignModule;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  process.env.SESSION_SECRET = "a".repeat(40);
  process.env.NEXT_PUBLIC_APP_URL = "https://example.com";
  sign = await import("../../apps/web/lib/qr/sign");
});

describe("signed table token", () => {
  it("round-trips tenant + branch + table", async () => {
    const token = await sign.signTableToken({ tenantId: TENANT, branchId: BRANCH, tableId: TABLE });
    const payload = await sign.verifyTableToken(token);
    expect(payload).toEqual({ tenantId: TENANT, branchId: BRANCH, tableId: TABLE });
  });

  it("is a JWT, not a guessable id", async () => {
    const token = await sign.signTableToken({ tenantId: TENANT, branchId: BRANCH, tableId: TABLE });
    expect(token.split(".")).toHaveLength(3);
    expect(token).not.toContain(TABLE);
  });

  it("a tampered token is rejected (friendly page, no data)", async () => {
    const token = await sign.signTableToken({ tenantId: TENANT, branchId: BRANCH, tableId: TABLE });
    const parts = token.split(".");
    const forged = `${parts[0]}.${Buffer.from(JSON.stringify({ t: TENANT, b: BRANCH, tb: "44444444-4444-4444-4444-444444444444" })).toString("base64url")}.${parts[2]}`;
    expect(await sign.verifyTableToken(forged)).toBeNull();
  });

  it("garbage and empty tokens are rejected without throwing", async () => {
    expect(await sign.verifyTableToken("")).toBeNull();
    expect(await sign.verifyTableToken("not-a-token")).toBeNull();
    expect(await sign.verifyTableToken("a".repeat(2000))).toBeNull();
  });

  it("signing refuses an incomplete payload", async () => {
    await expect(
      sign.signTableToken({ tenantId: TENANT, branchId: "", tableId: TABLE }),
    ).rejects.toThrow(/branch/);
  });

  it("token lifetime is bounded (8 hours)", () => {
    expect(sign.TABLE_TOKEN_TTL_SECONDS).toBe(8 * 60 * 60);
    expect(sign.TABLE_TOKEN_AUDIENCE).toBe("qr-table");
  });
});

describe("QR table page", () => {
  it("invalid token shows a friendly page, not a 404", () => {
    expect(TABLE_PAGE).toContain("This QR link is not valid");
    expect(TABLE_PAGE).toContain("Ask the waiter for a new QR card");
  });

  it("banner always shows the table", () => {
    expect(TABLE_PAGE).toContain('tr("Table {table}"');
  });

  it("rounds, order-again and service chips are wired", () => {
    expect(TABLE_PAGE).toContain("loadTableRounds");
    expect(TABLE_PAGE).toContain("loadOrderAgainItems");
    expect(TABLE_PAGE).toContain("ServiceChips");
  });

  it("a rate-limited table cannot keep ordering", () => {
    expect(TABLE_PAGE).toContain("rounds.canOrder");
    expect(SQL).toContain("v_recent < v_limit");
  });

  it("the signed token is what goes to the browser, never the old qr_token", () => {
    expect(SESSION_ROUTE).toContain('"join-signed"');
    expect(SESSION_ROUTE).toContain("loadTableContext");
    expect(TABLE_PAGE).not.toContain("qr_token");
  });

  it("old /m table cards point to a reprint instead of dying", () => {
    expect(OLD_M).toContain("That table card is old");
    expect(OLD_M).toContain("new QR card");
  });
});

describe("migration 0038", () => {
  it("is combined", () => {
    expect(COMBINE).toContain("0038_table_qr_w3.sql");
  });

  it("context validates tenant, branch and table together", () => {
    expect(SQL).toContain("function public.table_qr_context");
    expect(SQL).toContain("branch_id = v_branch");
    expect(SQL).toContain("table not found");
  });

  it("staff approval and rounds limit are settings", () => {
    expect(SQL).toContain("qr_staff_approval");
    expect(SQL).toContain("qr_max_rounds_per_hour");
  });

  it("order-again respects the refill policy", () => {
    expect(SQL).toContain("free_limited");
    expect(SQL).toContain("refill_allowed_qty_milli");
  });

  it("abuse attempts are logged and never deleted", () => {
    expect(SQL).toContain("qr_attempts_no_delete");
    expect(SQL).toContain("do instead nothing");
  });
});

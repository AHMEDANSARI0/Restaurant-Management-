import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_IDLE_MINUTES,
  QR_SECURITY_LEVELS,
  SERVICE_KINDS,
  blockedByRisk,
  evaluateRisk,
  guestLabel,
  idleExpiresAt,
  isSessionUsable,
  nextGuestNumber,
  normalizeSecurityLevel,
  riskSummary,
  serviceKindLabelKey,
  sessionTotals,
  shouldRequireConfirmation,
  type RiskInput,
} from "../../apps/web/lib/tables/sessions";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

const quiet: RiskInput = {
  level: 1,
  newDevice: false,
  amountMinor: 90000,
  thresholdMinor: 200000,
  blockedPhone: false,
  distant: false,
  ordersThisSession: 0,
  orderLimit: 3,
  waiterConfirmSetting: true,
};

describe("session ka waqt", () => {
  it("expires_at idle minutes se banta hai", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    expect(idleExpiresAt(now, 90).toISOString()).toBe("2026-12-01T13:30:00.000Z");
    expect(idleExpiresAt(now, 0).toISOString()).toBe(
      new Date(now.getTime() + DEFAULT_IDLE_MINUTES * 60_000).toISOString(),
    );
  });

  it("band session kabhi usable nahi", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    expect(isSessionUsable({ status: "closed", expiresAt: "2026-12-01T13:00:00.000Z" }, now)).toBe(false);
    expect(isSessionUsable({ status: "open", expiresAt: "2026-12-01T13:00:00.000Z" }, now)).toBe(true);
  });

  it("waqt guzar gaya to session dead", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    expect(isSessionUsable({ status: "open", expiresAt: "2026-12-01T11:59:59.000Z" }, now)).toBe(false);
  });
});

describe("guest labels", () => {
  it("Guest 1, Guest 2 ...", () => {
    expect(guestLabel(1)).toBe("Guest 1");
    expect(guestLabel(12)).toBe("Guest 12");
  });

  it("agla number mojood labels se", () => {
    expect(nextGuestNumber([])).toBe(1);
    expect(nextGuestNumber(["Guest 1", "Guest 2"])).toBe(3);
    expect(nextGuestNumber(["Guest 1", "Guest 3"])).toBe(4);
    expect(nextGuestNumber(["Koi baat nahi"])).toBe(2);
  });
});

describe("QR security levels", () => {
  it("1 se 4 tak, ghalat value default 1", () => {
    expect(QR_SECURITY_LEVELS).toEqual([1, 2, 3, 4]);
    expect(normalizeSecurityLevel(3)).toBe(3);
    expect(normalizeSecurityLevel(9)).toBe(1);
    expect(normalizeSecurityLevel("2")).toBe(2);
    expect(normalizeSecurityLevel(null)).toBe(1);
  });

  it("level 1 par sirf staff ki khuli session kaafi", () => {
    const risk = evaluateRisk({ ...quiet, level: 1 });
    expect(risk.requiresOpenSession).toBe(true);
    expect(risk.needsCode).toBe(false);
  });

  it("level 2 par table code chahiye", () => {
    expect(evaluateRisk({ ...quiet, level: 2 }).needsCode).toBe(true);
  });

  it("level 3 sirf nishan samajhta hai, rok nahi lagata", () => {
    const risk = evaluateRisk({ ...quiet, level: 3, distant: true, newDevice: true });
    expect(risk.signals).toContain("distant");
    expect(risk.blocks).toBe(false);
  });

  it("level 4 par nishan waiter ki tasdeeq mangwate hain", () => {
    const risk = evaluateRisk({ ...quiet, level: 4, newDevice: true });
    expect(risk.needsConfirmation).toBe(true);
    expect(risk.signals).toContain("new_device");
  });
});

describe("risk signals", () => {
  it("shant haal mein kuch nahi", () => {
    const risk = evaluateRisk(quiet);
    expect(risk.signals).toEqual([]);
    expect(risk.needsConfirmation).toBe(false);
    expect(risk.blocks).toBe(false);
  });

  it("bara amount", () => {
    expect(evaluateRisk({ ...quiet, amountMinor: 500000 }).signals).toContain("large_amount");
  });

  it("blocked number aur door ka phone", () => {
    const risk = evaluateRisk({ ...quiet, level: 3, blockedPhone: true, distant: true });
    expect(risk.signals).toEqual(expect.arrayContaining(["blocked_phone", "distant"]));
  });

  it("session ki hadd se zyada order par rok", () => {
    const risk = evaluateRisk({ ...quiet, ordersThisSession: 3, orderLimit: 3 });
    expect(risk.blocks).toBe(true);
    expect(risk.signals).toContain("order_limit");
  });

  it("owner ne tasdeeq band ki ho to signal par bhi nahi maangta", () => {
    const risk = evaluateRisk({ ...quiet, level: 4, newDevice: true, waiterConfirmSetting: false });
    expect(risk.needsConfirmation).toBe(false);
  });

  it("riskSummary saaf text deta hai", () => {
    expect(riskSummary([])).toBe("");
    expect(riskSummary(["new_device", "large_amount"])).toBe("New device, Large amount");
  });

  it("blockedByRisk sirf rok par", () => {
    expect(blockedByRisk({ ...quiet, ordersThisSession: 5 })).toBe(true);
    expect(blockedByRisk(quiet)).toBe(false);
  });

  it("shouldRequireConfirmation sirf tasdeeq par", () => {
    expect(shouldRequireConfirmation({ ...quiet, level: 4, distant: true })).toBe(true);
    expect(shouldRequireConfirmation(quiet)).toBe(false);
  });
});

describe("service requests", () => {
  it("chhe wajah — paani, cutlery, safai, shikayat, bill, other", () => {
    expect(SERVICE_KINDS).toEqual(["water", "cutlery", "clean", "complaint", "bill", "other"]);
  });

  it("har wajah ka label key hai", () => {
    for (const kind of SERVICE_KINDS) {
      expect(serviceKindLabelKey(kind)).toMatch(/^[A-Z]/);
    }
  });
});

describe("session ka hisaab", () => {
  it("orders, total aur kitne khule", () => {
    const totals = sessionTotals([
      { status: "open", totalMinor: 50000 },
      { status: "sent_to_kitchen", totalMinor: 30000 },
      { status: "completed", totalMinor: 20000 },
      { status: "voided", totalMinor: 90000 },
    ]);
    expect(totals.orders).toBe(3);
    expect(totals.openOrders).toBe(2);
    expect(totals.totalMinor).toBe(100000);
  });
});

describe("database aur wiring", () => {
  const migration = read("supabase/migrations/0023_sessions.sql");

  it("teen tables: session, guest, service request", () => {
    expect(migration).toContain("create table if not exists public.table_sessions");
    expect(migration).toContain("create table if not exists public.guest_sessions");
    expect(migration).toContain("create table if not exists public.service_requests");
  });

  it("aik table par aik hi khuli session (DB level)", () => {
    expect(migration).toContain("table_sessions_one_open_idx");
    expect(migration).toContain("where status = 'open'");
  });

  it("session band hone par guest token bhi dead", () => {
    expect(migration).toContain("set revoked_at = now()");
    expect(migration).toContain("session closed");
    expect(migration).toContain("session expired");
  });

  it("idle session khud band (sweep)", () => {
    expect(migration).toContain("table_session_sweep");
    expect(migration).toContain("close_reason = 'idle'");
  });

  it("order risk par needs_confirmation set hota hai", () => {
    expect(migration).toContain("add column if not exists needs_confirmation");
  });

  it("QR order sirf khuli session mein (API)", () => {
    const route = read("apps/web/app/api/public/orders/route.ts");
    expect(route).toContain("placePublicOrder(");
    expect(read("apps/web/lib/public/place-order.ts")).toContain("session_required");
    expect(read("apps/web/lib/public/place-order.ts")).toContain("needsConfirmation");
  });

  it("guest cookie httpOnly hai", () => {
    const route = read("apps/web/app/api/public/session/route.ts");
    const cookie = read("apps/web/lib/tables/guest-cookie.ts");
    expect(route).toContain("GUEST_COOKIE");
    expect(cookie).toContain("httpOnly: true");
    expect(cookie).toContain('"guest_session"');
  });

  it("waiter board service requests aur tasdeeq dikhata hai", () => {
    const page = read("apps/web/app/(pos)/waiter/page.tsx");
    expect(page).toContain("serviceRequests");
    expect(page).toContain("loadPendingConfirmations");
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ageText,
  allowedNext,
  canTransition,
  etaText,
  isFinished,
  isToken,
  nextStep,
  riderLink,
  statusLabelKey,
  summarizeRiders,
  type RunStatus,
} from "../../apps/web/lib/delivery/runs";

/**
 * Phase 37 — delivery ka safar.
 *
 * Qanoon: halat aik taraf chalti hai. Delivered ke baad kuch nahi badalta —
 * warna rider ka "wapas on_way" aur dashboard ka hisaab dono ghalat ho jate hain.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

describe("halat ka safar", () => {
  it("assigned se sirf picked ya failed", () => {
    expect(allowedNext("assigned")).toEqual(["picked", "failed"]);
  });

  it("on_way se aage sirf delivered ya failed", () => {
    expect(canTransition("on_way", "delivered")).toBe(true);
    expect(canTransition("on_way", "picked")).toBe(false);
  });

  it("delivered/failed band halat hain — kuch nahi badalta", () => {
    for (const status of ["delivered", "failed"] as RunStatus[]) {
      expect(allowedNext(status)).toEqual([]);
      expect(isFinished(status)).toBe(true);
    }
    expect(canTransition("delivered", "on_way")).toBe(false);
  });

  it("agla qadam: assigned → picked → on_way → delivered", () => {
    expect(nextStep("assigned")).toBe("picked");
    expect(nextStep("picked")).toBe("on_way");
    expect(nextStep("on_way")).toBe("delivered");
    expect(nextStep("delivered")).toBeNull();
    expect(nextStep("failed")).toBeNull();
  });

  it("har halat ka label hai (screen par Roman Urdu nahi)", () => {
    for (const status of ["assigned", "picked", "on_way", "delivered", "failed"] as RunStatus[]) {
      expect(statusLabelKey(status)).toMatch(/^[A-Z][a-z]/);
    }
  });
});

describe("waqt ka hisaab", () => {
  const assignedAt = "2026-12-01T12:00:00.000Z";

  it("eta se pehle bacha hua waqt", () => {
    const now = new Date("2026-12-01T12:10:00.000Z");
    expect(etaText({ status: "on_way", assignedAt, etaMinutes: 30 }, now)).toBe("20 min");
  });

  it("der ho gayi to Late", () => {
    const now = new Date("2026-12-01T13:00:00.000Z");
    expect(etaText({ status: "on_way", assignedAt, etaMinutes: 30 }, now)).toBe("Late");
  });

  it("assigned par der ka label nahi (abhi nikla hi nahi)", () => {
    const now = new Date("2026-12-01T13:00:00.000Z");
    expect(etaText({ status: "assigned", assignedAt, etaMinutes: 30 }, now)).toBe("0 min");
  });

  it("delivered par ETA ki zaroorat nahi", () => {
    expect(etaText({ status: "delivered", assignedAt, etaMinutes: 30 })).toBe("Delivered");
  });

  it("age: minute phir ghante", () => {
    const now = new Date("2026-12-01T13:30:00.000Z");
    expect(ageText(assignedAt, now)).toBe("1h 30m");
    expect(ageText(assignedAt, new Date("2026-12-01T12:25:00.000Z"))).toBe("25 min");
  });
});

describe("riders ka kam", () => {
  it("chal rahe, mukammal, nakam aur auzat waqt", () => {
    const rows = [
      { riderId: "r1", riderName: "Ali", status: "on_way" as RunStatus, assignedAt: "2026-12-01T12:00:00Z" },
      { riderId: "r1", riderName: "Ali", status: "delivered" as RunStatus, assignedAt: "2026-12-01T11:00:00Z", deliveredAt: "2026-12-01T11:20:00Z" },
      { riderId: "r1", riderName: "Ali", status: "delivered" as RunStatus, assignedAt: "2026-12-01T10:00:00Z", deliveredAt: "2026-12-01T10:40:00Z" },
      { riderId: "r2", riderName: "Bilal", status: "assigned" as RunStatus, assignedAt: "2026-12-01T12:05:00Z" },
      { riderId: "r2", riderName: "Bilal", status: "failed" as RunStatus, assignedAt: "2026-12-01T09:00:00Z" },
    ];

    const load = summarizeRiders(rows);
    expect(load.map((row) => row.riderName)).toEqual(["Ali", "Bilal"]);

    const ali = load[0];
    expect(ali.active).toBe(1);
    expect(ali.done).toBe(2);
    expect(ali.failed).toBe(0);
    expect(ali.averageMinutes).toBe(30); // (20 + 40) / 2
  });

  it("jis rider ko assign nahi kiya wo alag row ban jata hai", () => {
    const load = summarizeRiders([
      { riderId: null, riderName: "", status: "assigned", assignedAt: "2026-12-01T12:00:00Z" },
    ]);
    expect(load[0].riderId).toBeNull();
    expect(load[0].riderName).toBe("—");
  });

  it("khali list par crash nahi", () => {
    expect(summarizeRiders([])).toEqual([]);
  });
});

describe("link aur token", () => {
  it("link saaf banta hai (double slash nahi)", () => {
    expect(riderLink("https://pos.example.com/", "abc")).toBe("https://pos.example.com/rider/abc");
  });

  it("token 32 hex — chhota ya ganda nahi chalta", () => {
    expect(isToken("a".repeat(32))).toBe(true);
    expect(isToken("a".repeat(31))).toBe(false);
    expect(isToken("Z".repeat(32))).toBe(false);
    expect(isToken("../../etc/passwd")).toBe(false);
  });
});

describe("database aur API", () => {
  const migration = read("supabase/migrations/0022_delivery.sql");

  it("delivery_runs table, token unique aur status check", () => {
    expect(migration).toContain("create table if not exists public.delivery_runs");
    expect(migration).toContain("unique (token)");
    expect(migration).toContain("check (status in ('assigned', 'picked', 'on_way', 'delivered', 'failed'))");
  });

  it("halat database mein bhi aik taraf chalti hai", () => {
    expect(migration).toContain("create or replace function public.delivery_set_status");
    expect(migration).toContain("run already %");
    expect(migration).toContain("if p_status = 'delivered' then");
  });

  it("delivery order par pata add hota hai", () => {
    expect(migration).toContain("add column if not exists delivery_address");
  });

  it("rider sirf apni run chhu sakta hai (RLS)", () => {
    expect(migration).toContain("delivery_runs_rider_update");
    expect(migration).toContain("auth_user_id = auth.uid()");
  });

  it("API token check karti hai aur ghalat safar rok deti hai", () => {
    const route = read("apps/web/app/api/rider/[token]/route.ts");
    expect(route).toContain("isToken(token)");
    expect(route).toContain("canTransition");
    expect(route).toContain("rateLimit");
    expect(route).toContain("invalid_transition");
  });

  it("rider page login ke baghair khulta hai", () => {
    const page = read("apps/web/app/(pos)/rider/[token]/page.tsx");
    expect(page).toContain("loadRunByToken");
    expect(page).not.toContain("PIN_SESSION_COOKIE");
  });

  it("admin board par assign aur WhatsApp link mojood", () => {
    const page = read("apps/web/app/(admin)/admin/delivery/page.tsx");
    expect(page).toContain("assignRiderAction");
    expect(page).toContain("waLink");
    expect(page).toContain('icon="truck"');
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  canReservationMove,
  canWaitlistMove,
  isNoShowDue,
  isReservationStatus,
  isUpcoming,
  isWaitlistStatus,
  minutesUntil,
  overlaps,
  partyText,
  quoteWaitMinutes,
  reservationLabelKey,
  reservationLink,
  slotEnd,
  sortByTime,
  summarizeReservations,
  timeText,
  waitlistLabelKey,
  waitlistPosition,
} from "../../apps/web/lib/tables/reservations";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

describe("reservation ka safar", () => {
  it("booked → seated → completed", () => {
    expect(canReservationMove("booked", "seated")).toBe(true);
    expect(canReservationMove("seated", "completed")).toBe(true);
  });

  it("no show aur cancel sirf booked se", () => {
    expect(canReservationMove("booked", "no_show")).toBe(true);
    expect(canReservationMove("booked", "cancelled")).toBe(true);
    expect(canReservationMove("seated", "no_show")).toBe(false);
  });

  it("band halat se wapas nahi", () => {
    for (const status of ["completed", "no_show", "cancelled"] as const) {
      expect(canReservationMove(status, "seated")).toBe(false);
      expect(canReservationMove(status, "booked")).toBe(false);
    }
  });

  it("waiting list ka safar", () => {
    expect(canWaitlistMove("waiting", "called")).toBe(true);
    expect(canWaitlistMove("called", "seated")).toBe(true);
    expect(canWaitlistMove("seated", "waiting")).toBe(false);
    expect(canWaitlistMove("left", "called")).toBe(false);
  });

  it("ghalat status qabool nahi", () => {
    expect(isReservationStatus("booked")).toBe(true);
    expect(isReservationStatus("walked_in")).toBe(false);
    expect(isWaitlistStatus("called")).toBe(true);
    expect(isWaitlistStatus("seated")).toBe(true);
    expect(isWaitlistStatus("booked")).toBe(false);
  });

  it("har halat ka label hai", () => {
    for (const status of ["booked", "seated", "completed", "no_show", "cancelled"] as const) {
      expect(reservationLabelKey(status)).toMatch(/^[A-Z]/);
    }
    for (const status of ["waiting", "called", "seated", "left", "cancelled"] as const) {
      expect(waitlistLabelKey(status)).toMatch(/^[A-Z]/);
    }
  });
});

describe("waqt aur slot", () => {
  it("slot ka aakhir", () => {
    expect(slotEnd({ start: "2026-12-01T20:00:00.000Z", minutes: 90 }).toISOString()).toBe(
      "2026-12-01T21:30:00.000Z",
    );
  });

  it("overlap: 20:00-21:30 aur 21:00-22:00 takra rahe hain", () => {
    expect(
      overlaps(
        { start: "2026-12-01T20:00:00.000Z", minutes: 90 },
        { start: "2026-12-01T21:00:00.000Z", minutes: 60 },
      ),
    ).toBe(true);
  });

  it("overlap nahi: 20:00-21:30 ke baad 21:30", () => {
    expect(
      overlaps(
        { start: "2026-12-01T20:00:00.000Z", minutes: 90 },
        { start: "2026-12-01T21:30:00.000Z", minutes: 60 },
      ),
    ).toBe(false);
  });

  it("ghalat tareekh par crash nahi", () => {
    expect(overlaps({ start: "kachra", minutes: 90 }, { start: "2026-12-01T21:00:00.000Z", minutes: 60 })).toBe(false);
  });

  it("kitne minute baqi", () => {
    const now = new Date("2026-12-01T19:30:00.000Z");
    expect(minutesUntil("2026-12-01T20:00:00.000Z", now)).toBe(30);
    expect(minutesUntil("2026-12-01T19:00:00.000Z", now)).toBe(-30);
  });

  it("15 minute grace ke baad no-show", () => {
    const now = new Date("2026-12-01T20:20:00.000Z");
    const reservation = { status: "booked" as const, reservedFor: "2026-12-01T20:00:00.000Z", durationMinutes: 90 };

    expect(isNoShowDue(reservation, 15, now)).toBe(true);
    expect(isNoShowDue(reservation, 25, now)).toBe(false);
    expect(isNoShowDue({ ...reservation, status: "seated" }, 15, now)).toBe(false);
  });

  it("aane wale 30 minute ke andar", () => {
    const now = new Date("2026-12-01T19:40:00.000Z");
    const soon = { status: "booked" as const, reservedFor: "2026-12-01T20:00:00.000Z", durationMinutes: 90 };
    const later = { ...soon, reservedFor: "2026-12-01T21:00:00.000Z" };

    expect(isUpcoming(soon, 30, now)).toBe(true);
    expect(isUpcoming(later, 30, now)).toBe(false);
  });

  it("waqt ke hisaab se tarteeb", () => {
    const sorted = sortByTime([
      { reservedFor: "2026-12-01T21:00:00.000Z" },
      { reservedFor: "2026-12-01T19:00:00.000Z" },
    ]);
    expect(sorted[0].reservedFor).toBe("2026-12-01T19:00:00.000Z");
  });

  it("24 ghante ka waqt (Asia/Karachi)", () => {
    expect(timeText("2026-12-01T15:00:00.000Z")).toBe("20:00");
    expect(timeText("kachra")).toBe("—");
  });
});

describe("waiting list", () => {
  it("khali table ho to wait 0", () => {
    expect(quoteWaitMinutes({ waitingParties: 1, freeTables: 2, averageTurnMinutes: 90, defaultQuote: 15 })).toBe(0);
  });

  it("jitne khare utni table — wait 0", () => {
    expect(quoteWaitMinutes({ waitingParties: 2, freeTables: 2, averageTurnMinutes: 90, defaultQuote: 15 })).toBe(0);
  });

  it("tables se zyada log — andaza", () => {
    const quote = quoteWaitMinutes({ waitingParties: 4, freeTables: 2, averageTurnMinutes: 60, defaultQuote: 15 });
    expect(quote).toBe(60);
  });

  it("koi table khali nahi — poora turn", () => {
    const quote = quoteWaitMinutes({ waitingParties: 1, freeTables: 0, averageTurnMinutes: 90, defaultQuote: 15 });
    expect(quote).toBe(90);
  });

  it("andaza 240 minute se zyada nahi", () => {
    expect(quoteWaitMinutes({ waitingParties: 40, freeTables: 1, averageTurnMinutes: 90, defaultQuote: 15 })).toBe(240);
  });

  it("position sirf khare aur bulaye gaye ka", () => {
    expect(waitlistPosition("waiting", 0)).toBe(1);
    expect(waitlistPosition("called", 2)).toBe(3);
    expect(waitlistPosition("seated", 0)).toBeNull();
  });
});

describe("chhoti cheezein", () => {
  it("party text", () => {
    expect(partyText(1)).toBe("1 guest");
    expect(partyText(4)).toBe("4 guests");
  });

  it("reservation link", () => {
    expect(reservationLink("https://pos.example.com/", "a".repeat(32))).toBe(
      `https://pos.example.com/r/${"a".repeat(32)}`,
    );
  });

  it("summary: cancel chhod kar", () => {
    const summary = summarizeReservations([
      { status: "booked", partySize: 2 },
      { status: "seated", partySize: 4 },
      { status: "no_show", partySize: 3 },
      { status: "cancelled", partySize: 6 },
    ]);

    expect(summary).toEqual({ count: 3, guests: 9, seated: 1, noShow: 1 });
  });
});

describe("database aur wiring", () => {
  const migration = read("supabase/migrations/0025_reservations.sql");

  it("reservations aur waiting list tables", () => {
    expect(migration).toContain("create table if not exists public.reservations");
    expect(migration).toContain("create table if not exists public.waitlist_entries");
  });

  it("aik table par takra hua booking nahi", () => {
    expect(migration).toContain("reservation_table_free");
    expect(migration).toContain("'table already booked'");
  });

  it("seated par table session khud khul jati hai", () => {
    expect(migration).toContain("table_session_open");
    expect(migration).toContain("if v_status = 'seated' and v_row.table_id is not null");
  });

  it("token se customer khud cancel kar sakta hai", () => {
    expect(migration).toContain("reservation_cancel_by_token");
    expect(migration).toContain("v_row.status <> 'booked'");
  });

  it("admin page aur public page mojood", () => {
    expect(read("apps/web/app/(admin)/admin/reservations/page.tsx")).toContain('icon="calendar"');
    expect(read("apps/web/app/(public)/r/[token]/page.tsx")).toContain("loadReservationByToken");
  });

  it("nav mein Reservations hai", () => {
    expect(read("apps/web/lib/nav/admin-nav.ts")).toContain('href: "/admin/reservations"');
  });
});

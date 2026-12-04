import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  COURSE_CHOICES,
  MAX_COURSE,
  activeLines,
  canChangeCourse,
  courseForItem,
  coursesInTicket,
  groupByCourse,
  heldLines,
  isHeld,
  nextCourseToFire,
  parseCourse,
  ticketProgress,
  type CourseLine,
} from "../../apps/web/lib/pos/courses";

/**
 * Phase 30 — course timing.
 *
 * Course 1 (starters) foran chalta hai; 2, 3 (mains, dessert) hold rehte hain
 * jab tak kitchen "Fire course" na dabaye. Ye test usi niyam ko lock karta hai.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function line(overrides: Partial<CourseLine>): CourseLine {
  return { course: 1, firedAt: null, ...overrides };
}

describe("course number", () => {
  it("ajeeb value 1..9 mein aa jati hai", () => {
    expect(parseCourse(undefined)).toBe(1);
    expect(parseCourse("3")).toBe(3);
    expect(parseCourse(0)).toBe(1);
    expect(parseCourse(-5)).toBe(1);
    expect(parseCourse(99)).toBe(MAX_COURSE);
    expect(parseCourse("abc")).toBe(1);
    expect(parseCourse(2.4)).toBe(2);
  });

  it("UI mein 4 course ke choices hain", () => {
    expect([...COURSE_CHOICES]).toEqual([1, 2, 3, 4]);
  });

  it("menu item ka default course, warna 1", () => {
    expect(courseForItem({ defaultCourse: 2 })).toBe(2);
    expect(courseForItem({ defaultCourse: null })).toBe(1);
    expect(courseForItem({})).toBe(1);
  });
});

describe("hold ka niyam", () => {
  it("course 1 kabhi hold nahi hota", () => {
    expect(isHeld(line({ course: 1 }))).toBe(false);
  });

  it("course 2 fire hone tak hold, fire ke baad nahi", () => {
    expect(isHeld(line({ course: 2 }))).toBe(true);
    expect(isHeld(line({ course: 2, firedAt: "2026-12-01T10:00:00Z" }))).toBe(false);
  });

  it("active aur held lines alag", () => {
    const lines = [
      line({ course: 1 }),
      line({ course: 2 }),
      line({ course: 2, firedAt: "2026-12-01T10:00:00Z" }),
    ];

    expect(activeLines(lines)).toHaveLength(2);
    expect(heldLines(lines)).toHaveLength(1);
  });

  it("agla course sab se chhoti ruki hui course hai", () => {
    expect(nextCourseToFire([line({ course: 1 })])).toBeNull();
    expect(nextCourseToFire([line({ course: 1 }), line({ course: 3 }), line({ course: 2 })])).toBe(2);
    expect(
      nextCourseToFire([line({ course: 2, firedAt: "2026-12-01T10:00:00Z" }), line({ course: 3 })]),
    ).toBe(3);
  });

  it("ticket ka progress: kul, chali hui, ruki hui", () => {
    const lines = [line({ course: 1 }), line({ course: 2 }), line({ course: 2 })];
    expect(ticketProgress(lines)).toEqual({ total: 3, fired: 1, held: 2 });
  });

  it("courses ki list tarteeb se", () => {
    expect(coursesInTicket([line({ course: 3 }), line({ course: 1 }), line({ course: 3 })])).toEqual([
      1, 3,
    ]);
  });

  it("group by course — har course ki apni list", () => {
    const groups = groupByCourse([
      line({ course: 2 }),
      line({ course: 1 }),
      line({ course: 2 }),
    ]);
    expect(groups.map((group) => group.course)).toEqual([1, 2]);
    expect(groups[1].lines).toHaveLength(2);
  });

  it("fire ho chuki line ka course nahi badal sakte", () => {
    expect(canChangeCourse({ course: 2, firedAt: null })).toBe(true);
    expect(canChangeCourse({ course: 2, firedAt: "2026-12-01T10:00:00Z" })).toBe(false);
  });
});

describe("database aur app", () => {
  it("migration 0021 mein course columns aur fire RPC hain", () => {
    const sql = read("supabase/migrations/0021_courses.sql");
    expect(sql).toContain("default_course");
    expect(sql).toContain("course_no");
    expect(sql).toContain("fired_at");
    expect(sql).toContain("create or replace function public.fire_course");
    expect(sql).toContain("order_course_status");
  });

  it("fire RPC sirf apne tenant ka order chhuta hai", () => {
    const sql = read("supabase/migrations/0021_courses.sql");
    expect(sql).toContain("tenant_id = v_tenant");
    expect(sql).toContain("fired_at is null");
  });

  it("KDS board fire button bhejta hai aur hold dikhata hai", () => {
    const board = read("apps/web/components/kds/kds-board.tsx");
    expect(board).toContain("/api/kds/courses/fire");
    expect(board).toContain("nextCourseToFire");
    expect(board).toContain("held");
  });

  it("order API line ka course save karta hai", () => {
    const route = read("apps/web/app/api/pos/orders/route.ts");
    expect(route).toContain("course_no");
    expect(route).toContain("line_no");
  });

  it("waiter screen par course chunne ka rasta hai", () => {
    const board = read("apps/web/components/pos/waiter-board.tsx");
    expect(board).toContain("COURSE_CHOICES");
    expect(board).toContain("setCourse");
  });
});

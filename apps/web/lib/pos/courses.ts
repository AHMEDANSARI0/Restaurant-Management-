/**
 * Phase 30 — course timing (starters → mains → dessert).
 *
 * Kitchen ek waqt sab kuch nahi banata: pehle course chalta hai, aage wale
 * "hold" rehte hain. Hold matlab — line order mein hai, magar abhi pakni nahi.
 *
 * Yahan saara hisaab pure functions mein hai (KDS aur POS dono isi ko bulate hain).
 */

/** Kitne course tak support (DB check bhi 1..9). */
export const MAX_COURSE = 9;

/** UI mein aam taur par itne course kaafi hote hain. */
export const COURSE_CHOICES = [1, 2, 3, 4] as const;

/** Kisi bhi ajeeb value ko 1..9 mein le aayein. */
export function parseCourse(value: unknown): number {
  const number = typeof value === "string" ? Number.parseInt(value, 10) : Number(value);
  if (!Number.isFinite(number)) return 1;
  const rounded = Math.round(number);
  if (rounded < 1) return 1;
  if (rounded > MAX_COURSE) return MAX_COURSE;
  return rounded;
}

/** KDS/POS ki line — itna hi chahiye. */
export type CourseLine = {
  course: number;
  firedAt: string | null;
};

/**
 * Line ruki hui hai? Course 1 kabhi nahi rukta (pehla course foran chalta hai).
 */
export function isHeld(line: CourseLine): boolean {
  return parseCourse(line.course) > 1 && !line.firedAt;
}

/** Sirf woh lines jo abhi chal chuki hain (ya course 1). */
export function activeLines<T extends CourseLine>(lines: readonly T[]): T[] {
  return lines.filter((line) => !isHeld(line));
}

/** Ruki hui lines. */
export function heldLines<T extends CourseLine>(lines: readonly T[]): T[] {
  return lines.filter(isHeld);
}

/** Ticket mein kaun kaun se course hain (tarteeb se). */
export function coursesInTicket(lines: readonly CourseLine[]): number[] {
  const courses = new Set<number>();
  for (const line of lines) courses.add(parseCourse(line.course));
  return [...courses].sort((a, b) => a - b);
}

/**
 * Agla course jo fire karna chahiye.
 * Sab se chhoti ruki hui course — warna null (kuch baqi nahi).
 */
export function nextCourseToFire(lines: readonly CourseLine[]): number | null {
  const held = heldLines(lines).map((line) => parseCourse(line.course));
  if (held.length === 0) return null;
  return Math.min(...held);
}

/** Ticket ka progress: kul lines, chali hui, ruki hui. */
export function ticketProgress(lines: readonly CourseLine[]): {
  total: number;
  fired: number;
  held: number;
} {
  const total = lines.length;
  const held = heldLines(lines).length;
  return { total, fired: total - held, held };
}

/** Lines ko course ke hisaab se group karein (tarteeb se). */
export function groupByCourse<T extends CourseLine>(lines: readonly T[]): { course: number; lines: T[] }[] {
  const map = new Map<number, T[]>();

  for (const line of lines) {
    const course = parseCourse(line.course);
    const list = map.get(course) ?? [];
    list.push(line);
    map.set(course, list);
  }

  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([course, list]) => ({ course, lines: list }));
}

/**
 * Kisi line ka course badalna — sirf jab wo abhi fire na hui ho.
 * Fire ho chuki line ka course badalna kitchen ke saath cheating hai.
 */
export function canChangeCourse(line: CourseLine & { firedAt?: string | null }): boolean {
  return !line.firedAt;
}

/** Naya cart line kis course ka hoga: item ka default, warna 1. */
export function courseForItem(item: { defaultCourse?: number | null }): number {
  return parseCourse(item.defaultCourse ?? 1);
}

/**
 * Phase 18 — kaun kya dekh sakta hai (pure functions, koi DB/next import nahi).
 *
 * Owner/manager = poora admin. Waiter/cashier/kitchen = sirf POS/KDS/shift.
 * Yahan koi "chhupa hua link" nahi — role ke hisaab se rasta badal jata hai.
 */

/** Admin (dashboard, reports, paisa) sirf in roles ke liye. */
export const ADMIN_ROLES = ["owner", "manager"] as const;

/** Staff (PIN wale) roles. */
export const STAFF_ROLES = ["waiter", "cashier", "kitchen", "rider"] as const;

/** Staff in jagahon par ja sakta hai (prefix match). */
/** Phase 27: `/waiter` — waiter ka phone view (staff ke liye). */
export const STAFF_PATHS = ["/pos", "/waiter", "/kds", "/shift", "/print", "/pin"] as const;

export function canUseAdmin(role: string | null | undefined): boolean {
  return !!role && (ADMIN_ROLES as readonly string[]).includes(role);
}

export function isStaffRole(role: string | null | undefined): boolean {
  return !!role && (STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Login ke baad us role ka ghar.
 *
 * Khyal rakhein: /admin kabhi default jawab nahi hona chahiye — warna non-admin
 * role admin layout se wapas /admin par chala jayega (redirect loop).
 */
export function homeForRole(role: string | null | undefined): string {
  if (role === "kitchen") return "/kds";
  // Phase 27: waiter ka ghar us ka phone view hai (bara POS cashier ke liye)
  if (role === "waiter") return "/waiter";
  if (canUseAdmin(role)) return "/admin";
  if (role === "platform_admin") return "/platform";
  return "/pos";
}

/**
 * Staff session (PIN) kis path par ja sakta hai?
 * Admin ka koi bhi page (`/admin/...`) yahan se band hai.
 */
export function staffCanOpen(role: string | null | undefined, pathname: string): boolean {
  const path = pathname.split("?")[0];
  if (path.startsWith("/admin")) return false;
  if (role === "kitchen") {
    return path === "/kds" || path.startsWith("/kds/") || path.startsWith("/print") || path.startsWith("/pin");
  }
  if (path.startsWith("/print")) return true;
  return (STAFF_PATHS as readonly string[]).some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Admin shell ke andar kaun kaun se item dikhein (owner/manager ke liye sab). */
export function visibleNavGroups<T extends { items: unknown[] }>(groups: T[], role: string | null | undefined): T[] {
  if (canUseAdmin(role)) return groups;
  return [];
}

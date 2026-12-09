/**
 * Phase 57 — permission keys (role → key), deny by default.
 *
 * Pehle routes sirf role dekhte the: `if (role !== "manager") 403`. Is se do
 * masle the:
 *   1. Tenant apne role bana kar unhe permission de/hata na sake.
 *   2. Naya route likhne wala bhool jaye to check reh jata tha.
 *
 * Ab asli sach DB hai (`role_permissions` + `public.has_permission`), aur ye file
 * sirf naam, fallback matrix aur policy rakhti hai. Koi bhi route jab permission
 * ke baghair chalta hai to `assertPermission` "permission_denied" deta hai —
 * chup-chaap allow nahi karta.
 *
 * Fallback matrix seed (0002) ki naqal hai — sirf us waqt use hoti hai jab DB se
 * matrix na mil sake (fresh install / test), taake "DB down" ka matlab
 * "sab allowed" na ho jaye.
 */

export const PERMISSION_KEYS = {
  orderCreate: "order.create",
  orderVoid: "order.void",
  orderCancel: "order.cancel",
  orderRefund: "order.refund",
  orderDiscount: "order.discount",
  priceChange: "order.price_change",
  paymentsConfirm: "payments.confirm",
  drawerOpen: "drawer.open",
  drawerClose: "drawer.close",
  reportsView: "reports.view",
  reportsExport: "reports.export",
  dataExport: "data.export",
  customersView: "customers.view",
  customersEdit: "customers.edit",
  staffManage: "staff.manage",
  settingsEdit: "settings.edit",
  menuEdit: "menu.edit",
  costView: "cost.view",
  inventoryAdjust: "inventory.adjust",
  securityManage: "security.manage",
} as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS] | string;

type RoleMatrix = Record<string, string[]>;

/** 0002_seed.sql ka mirror — sirf fallback. */
export const FALLBACK_MATRIX: RoleMatrix = {
  owner: ["*"],
  platform_admin: ["*"],
  manager: [
    "reports.view",
    "reports.export",
    "order.create",
    "order.void",
    "order.discount",
    "order.refund",
    "order.price_change",
    "order.cancel",
    "drawer.open",
    "drawer.close",
    "menu.edit",
    "menu.price_edit",
    "data.export",
    "settings.edit",
    "staff.manage",
    "inventory.adjust",
    "inventory.view",
    "customers.view",
    "customers.edit",
    "tables.manage",
    "delivery.assign",
    "payments.confirm",
    "shifts.manage",
    "attendance.view",
    "security.manage",
  ],
  cashier: [
    "order.create",
    "order.discount",
    "drawer.open",
    "drawer.close",
    "customers.view",
    "customers.edit",
    "payments.confirm",
  ],
  waiter: ["order.create", "customers.view", "tables.manage"],
  kitchen: ["order.create"],
  rider: ["delivery.assign"],
  customer: [],
};

/** Kya diye gaye keys `key` ko cover karte hain? */
export function grantsKey(granted: readonly string[], key: string): boolean {
  if (granted.includes("*")) return true;
  return granted.includes(key);
}

/**
 * Faisla. `granted === null` ka matlab hai "DB se nahi mila" — us waqt role ka
 * fallback use hota hai, magar unknown role par hamesha `false` (deny).
 */
export function can(
  role: string | null | undefined,
  key: string,
  granted: readonly string[] | null = null,
): boolean {
  if (granted) return grantsKey(granted, key);

  if (!role) return false;
  const fallback = FALLBACK_MATRIX[role];
  if (!fallback) return false;

  return grantsKey(fallback, key);
}

export class PermissionDeniedError extends Error {
  readonly code = "permission_denied";
  readonly key: string;
  readonly role: string;

  constructor(key: string, role: string) {
    super(`permission_denied:${key}`);
    this.name = "PermissionDeniedError";
    this.key = key;
    this.role = role;
  }
}

/** Route ke andar: agar haq nahi to throw (upar wala catch 403 banata hai). */
export function assertPermission(
  role: string | null | undefined,
  key: string,
  granted: readonly string[] | null = null,
): void {
  if (!can(role, key, granted)) {
    throw new PermissionDeniedError(key, role ?? "anonymous");
  }
}

/**
 * DB se jo matrix aaya (`role_permission_keys()`), us se ek role ki keys.
 * Shape: `{ manager: ["order.refund", ...], ... }` — jo na mile, null.
 */
export function keysForRole(matrix: unknown, role: string): string[] | null {
  if (!matrix || typeof matrix !== "object") return null;
  const value = (matrix as Record<string, unknown>)[role];
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === "string");
}

/** Owner ke paas sab kuch — UI ko "*" ke bajaye asli list dikhani ho to. */
export function isWildcardRole(role: string): boolean {
  return (FALLBACK_MATRIX[role] ?? []).includes("*");
}

/**
 * Sensitive actions jinke liye audit + security event lazmi hai. Route isi list
 * se `requireSensitive` chalata hai — naya sensitive action add karna bhoolna
 * mushkil ho jata hai.
 */
export const SENSITIVE_ACTIONS: Record<string, { permission: PermissionKey; event: string }> = {
  refund: { permission: PERMISSION_KEYS.orderRefund, event: "permission_denied" },
  void: { permission: PERMISSION_KEYS.orderVoid, event: "permission_denied" },
  discount: { permission: PERMISSION_KEYS.orderDiscount, event: "permission_denied" },
  "drawer-open": { permission: PERMISSION_KEYS.drawerOpen, event: "permission_denied" },
  "data-export": { permission: PERMISSION_KEYS.dataExport, event: "permission_denied" },
  "security-settings": { permission: PERMISSION_KEYS.securityManage, event: "permission_denied" },
};

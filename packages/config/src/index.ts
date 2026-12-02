export const ROLES = [
  "owner",
  "manager",
  "cashier",
  "waiter",
  "kitchen",
  "rider",
  "customer",
  "platform_admin",
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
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
  "cost.view",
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
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [...PERMISSIONS],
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
  platform_admin: [...PERMISSIONS],
};

export const ORDER_TYPES = ["dine_in", "takeaway", "delivery"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const ORDER_SOURCES = [
  "pos",
  "qr",
  "website",
  "widget",
  "api",
  "phone",
  "whatsapp",
  "aggregator",
] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const ORDER_STATUSES = [
  "received",
  "accepted",
  "preparing",
  "ready",
  "served",
  "out_for_delivery",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DEFAULTS = {
  businessDayCutoff: "05:00",
  timezone: "Asia/Karachi",
  currency: "PKR",
  pinLockoutAttempts: 5,
  pinLockoutMinutes: 15,
  posIdleTimeoutMinutes: 15,
  numberBlockSize: 25,
  orderAckTimeoutSeconds: 60,
  kdsHeartbeatSeconds: 30,
  kitchenCapacityPer15Min: 20,
} as const;

export const LOCALES = ["en", "ur"] as const;
export type Locale = (typeof LOCALES)[number];

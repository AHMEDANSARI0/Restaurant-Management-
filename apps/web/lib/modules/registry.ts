export type ModuleCode =
  | "pos_core"
  | "kds"
  | "printing"
  | "shifts"
  | "tables"
  | "reports"
  | "admin"
  | "deals"
  | "gift_cards"
  | "inventory"
  | "delivery"
  | "khata"
  | "multi_branch"
  | "tips"
  | "ledger"
  | "ordering_online"
  | "qr_ordering"
  | "website_builder"
  | "campaigns"
  | "reviews"
  | "reservations"
  | "platform_console";

export type ModuleKind = "core" | "feature" | "frozen";

export type ModuleDefinition = {
  code: ModuleCode;
  name: string;
  nameUr: string;
  kind: ModuleKind;
  frozen: boolean;
  defaultEnabled: boolean;
  hint: string[] | null;
};

export const MODULES: readonly ModuleDefinition[] = [
  { code: "pos_core", name: "POS", nameUr: "کاؤنٹر", kind: "core", frozen: false, defaultEnabled: true, hint: ["/pos"] },
  { code: "kds", name: "Kitchen display", nameUr: "کچن اسکرین", kind: "core", frozen: false, defaultEnabled: true, hint: ["/kds"] },
  { code: "printing", name: "Printing", nameUr: "پرنٹ", kind: "core", frozen: false, defaultEnabled: true, hint: ["/admin/print"] },
  { code: "shifts", name: "Shifts", nameUr: "شفٹ", kind: "core", frozen: false, defaultEnabled: true, hint: ["/shift"] },
  { code: "tables", name: "Tables", nameUr: "میز", kind: "core", frozen: false, defaultEnabled: true, hint: ["/waiter", "/admin/tables"] },
  { code: "reports", name: "Reports", nameUr: "رپورٹس", kind: "core", frozen: false, defaultEnabled: true, hint: ["/admin/reports", "/admin/alerts"] },
  { code: "admin", name: "Admin", nameUr: "ایڈمن", kind: "core", frozen: false, defaultEnabled: true, hint: ["/admin"] },
  { code: "deals", name: "Deals", nameUr: "ڈیل", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/discounts", "/admin/deals"] },
  { code: "gift_cards", name: "Gift cards", nameUr: "گفٹ کارڈ", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/gift-cards"] },
  { code: "inventory", name: "Inventory", nameUr: "اسٹاک", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/inventory"] },
  { code: "delivery", name: "Delivery", nameUr: "ڈیلیوری", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/delivery"] },
  { code: "khata", name: "Khata", nameUr: "کھاتہ", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/khata"] },
  { code: "multi_branch", name: "Multi-branch", nameUr: "متعدد برانچ", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/branches"] },
  { code: "tips", name: "Tips", nameUr: "ٹپ", kind: "feature", frozen: false, defaultEnabled: false, hint: null },
  { code: "ledger", name: "Ledger", nameUr: "لیجر", kind: "feature", frozen: false, defaultEnabled: false, hint: ["/admin/accounting"] },
  { code: "ordering_online", name: "Online ordering", nameUr: "آن لائن آرڈر", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/site"] },
  { code: "qr_ordering", name: "QR ordering", nameUr: "کیو آر آرڈر", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/t", "/m"] },
  { code: "website_builder", name: "Website", nameUr: "ویب سائٹ", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/admin/website"] },
  { code: "campaigns", name: "Campaigns", nameUr: "کیمپین", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/admin/campaigns"] },
  { code: "reviews", name: "Reviews", nameUr: "ریویو", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/admin/reviews"] },
  { code: "reservations", name: "Reservations", nameUr: "ریزرویشن", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/admin/reservations"] },
  { code: "platform_console", name: "Platform", nameUr: "پلیٹ فارم", kind: "frozen", frozen: true, defaultEnabled: false, hint: ["/platform"] },
] as const;

const BY_CODE = new Map<string, ModuleDefinition>(MODULES.map((m) => [m.code, m]));

export function isModuleCode(value: string): value is ModuleCode {
  return BY_CODE.has(value);
}

export function moduleDefinition(code: ModuleCode): ModuleDefinition {
  const found = BY_CODE.get(code);
  if (!found) throw new Error(`unknown module: ${code}`);
  return found;
}

export const FROZEN_MODULES: readonly ModuleCode[] = MODULES.filter((m) => m.frozen).map((m) => m.code);

export const CORE_MODULES: readonly ModuleCode[] = MODULES.filter((m) => m.kind === "core").map((m) => m.code);

export type ModuleState = { code: ModuleCode; enabled: boolean };

export function resolveModuleState(
  code: ModuleCode,
  overrides: ReadonlyMap<string, boolean>,
  planModules: ReadonlyMap<string, boolean>,
): boolean {
  const override = overrides.get(code);
  if (override !== undefined) return override;
  const plan = planModules.get(code);
  if (plan !== undefined) return plan;
  return moduleDefinition(code).defaultEnabled;
}

export function enabledModules(
  overrides: ReadonlyMap<string, boolean>,
  planModules: ReadonlyMap<string, boolean>,
): ModuleCode[] {
  return MODULES.filter((m) => resolveModuleState(m.code, overrides, planModules)).map((m) => m.code);
}

/** Saare module codes (nav filter specificity ke liye). */
export const MODULE_CODES: readonly ModuleCode[] = MODULES.map((module) => module.code);

export function modulesForHint(hint: string): ModuleCode[] {
  return MODULES.filter((m) => (m.hint ?? []).some((prefix) => hint === prefix || hint.startsWith(`${prefix}/`))).map(
    (m) => m.code,
  );
}

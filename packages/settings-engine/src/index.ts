import { z } from "zod";

export type SettingScope = "tenant" | "branch" | "order_type";
export type SettingStatus = "draft" | "published";

export interface SettingDefinition {
  key: string;
  scope: SettingScope;
  schema: z.ZodTypeAny;
  defaultValue: unknown;
  description: string;
}

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const currencySchema = z.string().regex(/^[A-Z]{3}$/);
const timezoneSchema = z.string().min(1).max(60);

export const SETTING_REGISTRY: SettingDefinition[] = [
  { key: "business_day_cutoff", scope: "branch", schema: timeSchema, defaultValue: "05:00", description: "Business day cutoff (HH:MM). Sales after midnight belong to previous business day." },
  { key: "currency", scope: "tenant", schema: currencySchema, defaultValue: "PKR", description: "ISO currency code for this tenant." },
  { key: "timezone", scope: "branch", schema: timezoneSchema, defaultValue: "Asia/Karachi", description: "IANA timezone for display and reporting." },
  { key: "tax_mode", scope: "tenant", schema: z.enum(["inclusive", "exclusive"]), defaultValue: "exclusive", description: "Whether menu prices include tax." },
  { key: "service_charge_percent", scope: "order_type", schema: z.number().min(0).max(100), defaultValue: 0, description: "Service charge percent per order type." },
  { key: "packaging_fee_minor", scope: "order_type", schema: z.number().int().min(0), defaultValue: 0, description: "Packaging fee in minor units." },
  { key: "minimum_order_minor", scope: "order_type", schema: z.number().int().min(0), defaultValue: 0, description: "Minimum order in minor units." },
  { key: "receipt_header", scope: "tenant", schema: z.string().max(500), defaultValue: "", description: "Receipt header text." },
  { key: "receipt_footer", scope: "tenant", schema: z.string().max(500), defaultValue: "", description: "Receipt footer text." },
  { key: "pos_idle_timeout_minutes", scope: "tenant", schema: z.number().int().min(1).max(240), defaultValue: 15, description: "POS idle session timeout." },
  { key: "pin_lockout_attempts", scope: "tenant", schema: z.number().int().min(1).max(20), defaultValue: 5, description: "Failed PIN attempts before lockout." },
  { key: "pin_lockout_minutes", scope: "tenant", schema: z.number().int().min(1).max(1440), defaultValue: 15, description: "PIN lockout duration in minutes." },
  { key: "kds_late_alert_minutes", scope: "tenant", schema: z.number().int().min(1).max(240), defaultValue: 15, description: "Minutes before a kitchen order is flagged late." },
  { key: "online_ordering_enabled", scope: "branch", schema: z.boolean(), defaultValue: true, description: "Whether online ordering is enabled for this branch." },
  { key: "auto_gratuity_threshold", scope: "order_type", schema: z.number().int().min(0).max(100), defaultValue: 0, description: "Guest count above which auto-gratuity applies (0 = off)." },
  { key: "order_ack_timeout_seconds", scope: "tenant", schema: z.number().int().min(10).max(600), defaultValue: 60, description: "Seconds before an unacknowledged online order escalates." },
  { key: "kitchen_capacity_per_15min", scope: "branch", schema: z.number().int().min(1).max(500), defaultValue: 20, description: "Max orders per 15-minute interval before busy mode." },
  { key: "display_decimals", scope: "tenant", schema: z.number().int().min(0).max(3), defaultValue: 0, description: "Decimals shown on screen and receipts. Storage always keeps full precision." },
  { key: "rounding_unit_minor", scope: "tenant", schema: z.number().int().min(1).max(1000), defaultValue: 100, description: "Round the order total to this many minor units (100 = nearest rupee)." },
  { key: "number_block_size", scope: "tenant", schema: z.number().int().min(5).max(500), defaultValue: 25, description: "Order numbers pre-allocated per device block." },
  { key: "table_idle_timeout_minutes", scope: "tenant", schema: z.number().int().min(15).max(600), defaultValue: 90, description: "Minutes an untouched table session stays open before it closes itself." },
  { key: "qr_security_level", scope: "tenant", schema: z.number().int().min(1).max(4), defaultValue: 1, description: "QR security: 1 session only, 2 session plus table code, 3 location risk signals, 4 risk-based waiter confirmation." },
  { key: "qr_risk_confirm", scope: "tenant", schema: z.boolean(), defaultValue: true, description: "Ask the waiter to confirm QR orders that trigger a risk signal." },
  { key: "qr_risk_amount_minor", scope: "tenant", schema: z.number().int().min(0), defaultValue: 200000, description: "Order value that counts as a risk signal (0 = off)." },
  { key: "qr_session_order_limit", scope: "tenant", schema: z.number().int().min(1).max(20), defaultValue: 6, description: "Orders one table session may place from guest phones before staff must confirm." },
  { key: "group_cart_enabled", scope: "tenant", schema: z.boolean(), defaultValue: true, description: "Let guests at one table share a cart and send one combined order." },
];

export type SettingKey = (typeof SETTING_REGISTRY)[number]["key"];

export function getSettingDefinition(key: string): SettingDefinition | undefined {
  return SETTING_REGISTRY.find((d) => d.key === key);
}

export function validateSettingValue(key: string, value: unknown): unknown {
  const def = getSettingDefinition(key);
  if (!def) throw new Error(`Unknown setting key: ${key}`);
  return def.schema.parse(value);
}

export interface SettingVersion {
  id: string;
  tenantId: string;
  scope: SettingScope;
  scopeId: string;
  key: string;
  version: number;
  value: unknown;
  status: SettingStatus;
  createdBy: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export function nextVersion(versions: SettingVersion[]): number {
  if (versions.length === 0) return 1;
  return Math.max(...versions.map((v) => v.version)) + 1;
}

export function publishedVersion(versions: SettingVersion[]): SettingVersion | undefined {
  return versions
    .filter((v) => v.status === "published")
    .sort((a, b) => b.version - a.version)[0];
}

export function draftVersion(versions: SettingVersion[]): SettingVersion | undefined {
  return versions
    .filter((v) => v.status === "draft")
    .sort((a, b) => b.version - a.version)[0];
}

export function resolveSettingValue(
  versions: SettingVersion[],
  fallback: unknown,
): unknown {
  const pub = publishedVersion(versions);
  return pub ? pub.value : fallback;
}

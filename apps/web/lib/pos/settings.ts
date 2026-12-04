import { CURRENCIES, type Currency, type CurrencyCode } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";

export type PosSettings = {
  currency: Currency;
  taxMode: "inclusive" | "exclusive";
  displayDecimals: number;
  roundingUnitMinor: number;
  serviceChargePercentBps: number;
  businessDayCutoff: string;
  timezone: string;
  receiptHeader: string;
  receiptFooter: string;
  lateAlertMinutes: number;
  tableIdleMinutes: number;
  qrSecurityLevel: number;
  riskConfirmEnabled: boolean;
  riskAmountThresholdMinor: number;
  sessionOrderLimit: number;
  groupCartEnabled: boolean;
};

const FALLBACK: PosSettings = {
  currency: CURRENCIES.PKR,
  taxMode: "inclusive",
  displayDecimals: 0,
  roundingUnitMinor: 100,
  serviceChargePercentBps: 0,
  businessDayCutoff: "05:00",
  timezone: "Asia/Karachi",
  receiptHeader: "",
  receiptFooter: "",
  lateAlertMinutes: 15,
  tableIdleMinutes: 90,
  qrSecurityLevel: 1,
  riskConfirmEnabled: true,
  riskAmountThresholdMinor: 200000,
  sessionOrderLimit: 6,
  groupCartEnabled: true,
};

function pickCurrency(code: unknown): Currency {
  if (typeof code === "string" && code in CURRENCIES) {
    return CURRENCIES[code as CurrencyCode];
  }
  return FALLBACK.currency;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export async function loadPosSettings(tenantId: string, branchId: string): Promise<PosSettings> {
  const supabase = createAdminClient();

  const [{ data: tenantSettings }, { data: branch }] = await Promise.all([
    supabase.from("settings").select("key, value").eq("tenant_id", tenantId).eq("scope", "tenant"),
    supabase
      .from("branches")
      .select("timezone, business_day_cutoff")
      .eq("tenant_id", tenantId)
      .eq("id", branchId)
      .maybeSingle(),
  ]);

  const map = new Map<string, unknown>();
  for (const row of tenantSettings ?? []) {
    map.set(row.key as string, row.value);
  }

  const currency = pickCurrency(map.get("currency") ?? FALLBACK.currency.code);
  const taxMode = map.get("tax_mode") === "exclusive" ? "exclusive" : "inclusive";
  const displayDecimalsRaw = asNumber(map.get("display_decimals"), currency.displayDecimals);
  const displayDecimals = Math.min(Math.max(Math.trunc(displayDecimalsRaw), 0), currency.exponent);

  return {
    currency,
    taxMode,
    displayDecimals,
    roundingUnitMinor: Math.max(1, Math.trunc(asNumber(map.get("rounding_unit_minor"), FALLBACK.roundingUnitMinor))),
    serviceChargePercentBps: Math.max(
      0,
      Math.trunc(asNumber(map.get("service_charge_percent"), 0) * 100),
    ),
    businessDayCutoff: asString(branch?.business_day_cutoff, FALLBACK.businessDayCutoff),
    timezone: asString(branch?.timezone, FALLBACK.timezone),
    receiptHeader: asString(map.get("receipt_header"), ""),
    receiptFooter: asString(map.get("receipt_footer"), ""),
    lateAlertMinutes: Math.max(0, Math.trunc(asNumber(map.get("kds_late_alert_minutes"), 15))),
    tableIdleMinutes: Math.max(5, Math.trunc(asNumber(map.get("table_idle_timeout_minutes"), 90))),
    qrSecurityLevel: Math.min(4, Math.max(1, Math.trunc(asNumber(map.get("qr_security_level"), 1)))),
    riskConfirmEnabled: map.get("qr_risk_confirm") !== false,
    riskAmountThresholdMinor: Math.max(0, Math.trunc(asNumber(map.get("qr_risk_amount_minor"), 200000))),
    sessionOrderLimit: Math.max(1, Math.trunc(asNumber(map.get("qr_session_order_limit"), 6))),
    groupCartEnabled: map.get("group_cart_enabled") !== false,
  };
}

export function businessDateFor(now: Date, timezone: string, cutoff: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const localDate = `${get("year")}-${get("month")}-${get("day")}`;
  const localMinutes = Number(get("hour")) * 60 + Number(get("minute"));

  const [cutoffHour = "0", cutoffMinute = "0"] = cutoff.split(":");
  const cutoffMinutes = Number(cutoffHour) * 60 + Number(cutoffMinute);

  if (localMinutes >= cutoffMinutes) return localDate;

  const previous = new Date(`${localDate}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

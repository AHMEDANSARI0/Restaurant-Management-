export type Currency = "PKR" | "USD";

export type ReportRange = { from: string; to: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function clampRange(range: ReportRange, today: string, maxDays = 366): ReportRange {
  const from = isValidDate(range.from) ? range.from : today;
  const to = isValidDate(range.to) ? range.to : today;

  const [start, end] = from <= to ? [from, to] : [to, from];
  const spanDays =
    Math.round(
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
    ) + 1;

  if (spanDays <= maxDays) return { from: start, to: end };

  const shifted = new Date(Date.parse(`${end}T00:00:00Z`) - (maxDays - 1) * 86_400_000);
  return { from: shifted.toISOString().slice(0, 10), to: end };
}

export function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(header: readonly string[], rows: readonly (readonly (string | number | null)[])[]): string {
  const lines = [header.map(csvEscape).join(",")];
  for (const row of rows) lines.push(row.map(csvEscape).join(","));
  return `${lines.join("\n")}\n`;
}

export function majorUnits(minor: number, exponent = 2): string {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  const whole = Math.floor(absolute / 10 ** exponent);
  const fraction = String(absolute % 10 ** exponent).padStart(exponent, "0");
  return exponent === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

export function sharePercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function previousRange(range: ReportRange): ReportRange {
  const start = Date.parse(`${range.from}T00:00:00Z`);
  const end = Date.parse(`${range.to}T00:00:00Z`);
  const span = end - start;
  return {
    from: new Date(start - span - 86_400_000).toISOString().slice(0, 10),
    to: new Date(start - 86_400_000).toISOString().slice(0, 10),
  };
}

export function hourlyBuckets(
  rows: readonly { hour: number; order_count: number; net_minor: number }[],
): { hour: number; order_count: number; net_minor: number; label: string }[] {
  const byHour = new Map<number, { order_count: number; net_minor: number }>();
  for (const row of rows) {
    const current = byHour.get(row.hour) ?? { order_count: 0, net_minor: 0 };
    byHour.set(row.hour, {
      order_count: current.order_count + row.order_count,
      net_minor: current.net_minor + row.net_minor,
    });
  }

  return [...byHour.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, value]) => ({
      hour,
      order_count: value.order_count,
      net_minor: value.net_minor,
      label: `${String(hour).padStart(2, "0")}:00`,
    }));
}

export function formatQuantity(quantityMilli: number): string {
  const whole = Math.trunc(quantityMilli / 1000);
  const fraction = Math.abs(quantityMilli % 1000);
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(3, "0").replace(/0+$/, "")}`;
}

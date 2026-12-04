export type SharedLine = {
  id: string;
  guestLabel: string;
  menuItemId: string;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  note: string | null;
  courseNo: number;
};

export type GuestCart = {
  label: string;
  lines: SharedLine[];
  itemCount: number;
  subtotalMinor: number;
};

export function lineTotalMinor(line: Pick<SharedLine, "unitPriceMinor" | "quantityMilli">): number {
  return Math.round((line.unitPriceMinor * line.quantityMilli) / 1000);
}

export function cartSubtotal(lines: SharedLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotalMinor(line), 0);
}

export function cartItemCount(lines: SharedLine[]): number {
  return lines.reduce((sum, line) => sum + Math.round(line.quantityMilli / 1000), 0);
}

export function groupByGuest(lines: SharedLine[]): GuestCart[] {
  const map = new Map<string, SharedLine[]>();

  for (const line of lines) {
    const list = map.get(line.guestLabel) ?? [];
    list.push(line);
    map.set(line.guestLabel, list);
  }

  return [...map.entries()]
    .map(([label, guestLines]) => ({
      label,
      lines: guestLines,
      itemCount: cartItemCount(guestLines),
      subtotalMinor: cartSubtotal(guestLines),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
}

export function mergeLines(lines: SharedLine[]): SharedLine[] {
  const map = new Map<string, SharedLine>();

  for (const line of lines) {
    const key = `${line.guestLabel}|${line.menuItemId}|${line.note ?? ""}|${line.courseNo}`;
    const existing = map.get(key);

    if (existing) {
      map.set(key, { ...existing, quantityMilli: existing.quantityMilli + line.quantityMilli });
    } else {
      map.set(key, { ...line });
    }
  }

  return [...map.values()];
}

export function canSend(lines: SharedLine[]): boolean {
  return lines.length > 0 && cartSubtotal(lines) >= 0;
}

export function sendPreview(lines: SharedLine[]): { guests: number; items: number; subtotalMinor: number } {
  const guests = new Set(lines.map((line) => line.guestLabel));
  return { guests: guests.size, items: cartItemCount(lines), subtotalMinor: cartSubtotal(lines) };
}

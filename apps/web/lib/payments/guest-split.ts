export type GuestLine = {
  orderItemId: string;
  guestLabel: string | null;
  name: string;
  totalMinor: number;
  paidMinor: number;
};

export type GuestShare = {
  label: string;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  items: GuestLine[];
  settled: boolean;
};

export const UNASSIGNED_LABEL = "Shared";

export function guestShareOf(lines: GuestLine[]): GuestShare[] {
  const map = new Map<string, GuestLine[]>();

  for (const line of lines) {
    const label = line.guestLabel?.trim() || UNASSIGNED_LABEL;
    const list = map.get(label) ?? [];
    list.push(line);
    map.set(label, list);
  }

  return [...map.entries()]
    .map(([label, items]) => {
      const totalMinor = items.reduce((sum, item) => sum + Math.max(0, item.totalMinor), 0);
      const paidMinor = items.reduce((sum, item) => sum + Math.min(item.paidMinor, item.totalMinor), 0);
      const dueMinor = Math.max(0, totalMinor - paidMinor);

      return { label, totalMinor, paidMinor, dueMinor, items, settled: dueMinor === 0 };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
}

export function guestsWithDue(shares: GuestShare[]): GuestShare[] {
  return shares.filter((share) => share.dueMinor > 0);
}

export function guestShareLabel(shares: GuestShare[], label: string): GuestShare | undefined {
  return shares.find((share) => share.label === label);
}

export function everyGuestSettled(shares: GuestShare[]): boolean {
  return shares.length > 0 && shares.every((share) => share.settled);
}

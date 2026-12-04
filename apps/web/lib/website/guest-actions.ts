"use server";

import { anonymizeGuestData, exportGuestData, type GuestData } from "@/lib/website/ordering";

/** Guest apna data dekh/le jaye — koi login nahi, sirf order token. */
export async function exportGuestDataAction(orderToken: string): Promise<GuestData | null> {
  if (!/^[0-9a-f-]{36}$/i.test(orderToken)) return null;
  return exportGuestData(orderToken);
}

/** Naam/phone/notes hata dein. Raqam aur order history waisi hi rehti hai. */
export async function anonymizeGuestDataAction(
  orderToken: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(orderToken)) return { ok: false, error: "token" };
  return anonymizeGuestData(orderToken);
}

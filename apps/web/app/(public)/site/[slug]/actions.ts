"use server";

import { revalidatePath } from "next/cache";
import {
  canSubmitContact,
  canSubmitReview,
  loadDeliveryCheck,
  submitSiteContact,
  submitSiteReview,
  type DeliveryCheck,
  type MarketingActionResult,
} from "@/lib/website/marketing";

/** "Kya hum aapke ilaqay mein delivery karte hain?" — kabhi jhoota "haan" nahi. */
export async function checkDeliveryAction(
  slug: string,
  area: string,
): Promise<DeliveryCheck> {
  return loadDeliveryCheck(slug, area.slice(0, 60));
}

export async function contactAction(input: {
  slug: string;
  name: string;
  phone: string;
  message: string;
}): Promise<MarketingActionResult<{ duplicate: boolean }>> {
  if (canSubmitContact(input)) return { ok: false, error: canSubmitContact(input) ?? "failed" };

  const result = await submitSiteContact(input);
  if (result.ok) revalidatePath(`/site/${input.slug}`);
  return result;
}

export async function reviewAction(input: {
  slug: string;
  orderToken: string;
  itemId: string;
  rating: number;
  body?: string;
  customerName?: string;
}): Promise<MarketingActionResult<{ status: "pending" }>> {
  const problem = canSubmitReview(input);
  if (problem) return { ok: false, error: problem };

  return submitSiteReview(input);
}

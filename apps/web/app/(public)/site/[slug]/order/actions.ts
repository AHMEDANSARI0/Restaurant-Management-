"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { log } from "@/lib/logger";
import { ORDER_ERRORS, orderErrorCode } from "@/lib/website/cart-server";

type CartInput = { itemId?: unknown; variantId?: unknown; quantity?: unknown }[];

function parseCart(raw: string): { itemId: string; variantId: string | null; quantity: number }[] {
  try {
    const parsed = JSON.parse(raw) as CartInput;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        itemId: String(row.itemId ?? ""),
        variantId: row.variantId ? String(row.variantId) : null,
        quantity: Math.max(1, Math.min(20, Number(row.quantity ?? 1))),
      }))
      .filter((row) => row.itemId);
  } catch {
    return [];
  }
}

/** 48.3 — website cart se asli order. Prices server par (RPC) dobara ginai jati hain. */
export async function placeSiteOrderAction(formData: FormData): Promise<void> {
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const phone = String(formData.get("phone") ?? "").trim().slice(0, 30);
  const orderType = String(formData.get("orderType") ?? "takeaway");
  const area = String(formData.get("area") ?? "").trim().slice(0, 60);
  const address = String(formData.get("address") ?? "").trim().slice(0, 240);
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 240);
  const items = parseCart(String(formData.get("cart") ?? "[]"));

  const back = `/site/${slug}/order`;

  if (!slug) redirect("/");
  if (items.length === 0) redirect(`${back}?error=empty`);
  if (orderType !== "delivery" && orderType !== "takeaway" && orderType !== "pickup") {
    redirect(`${back}?error=type`);
  }

  const supabase = createAdminClient();

  // halka rate limit: aik phone se 10 minute mein 3 se zyada order nahi
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) redirect(`${back}?error=phone`);

  const { count } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("customer_phone", phone)
    .gte("created_at", since);

  if ((count ?? 0) >= 3) redirect(`${back}?error=rate`);

  const { data, error } = await supabase.rpc("site_place_order", {
    p: {
      slug,
      customer_name: name,
      customer_phone: phone,
      order_type: orderType,
      area,
      address,
      notes,
      items,
    },
  });

  if (error || !data) {
    log("warn", "site.order.failed", { error: error?.message });
    const message = (error?.message ?? "").toLowerCase();
    const matched = ORDER_ERRORS.find((needle) => message.includes(needle));
    redirect(`${back}?error=${orderErrorCode(matched ?? message)}`);
  }

  const token = String((data as { public_token?: string }).public_token ?? "");
  redirect(`/site/${slug}/order/${token}`);
}

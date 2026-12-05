import { createAdminClient } from "@/lib/supabase/admin";
import { parsePublicBill, type PublicBill } from "../claims/claims";
import { error as logError } from "../logger";

export type SitePayment = {
  bill: PublicBill | null;
  orderSource: string | null;
  onlineMethods: { code: string; name: string }[];
};

/** 48.4 — website order ka payment haal (sirf online methods, sirf usi restaurant ka). */
export async function loadSitePayment(slug: string, token: string): Promise<SitePayment> {
  const empty: SitePayment = { bill: null, orderSource: null, onlineMethods: [] };
  if (!/^[0-9a-f-]{36}$/i.test(token)) return empty;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_payment_view", {
    p_tenant_slug: slug,
    p_token: token,
  });

  if (error || !data) {
    if (error) logError("site.payment.view_failed", { error: error.message });
    return empty;
  }

  const raw = data as Record<string, unknown>;
  return {
    bill: parsePublicBill(raw),
    orderSource: raw.order_source ? String(raw.order_source) : null,
    onlineMethods: Array.isArray(raw.methods)
      ? (raw.methods as Record<string, unknown>[]).map((row) => ({
          code: String(row.code ?? ""),
          name: String(row.name ?? ""),
        }))
      : [],
  };
}

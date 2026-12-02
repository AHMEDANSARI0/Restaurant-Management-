import { createAdminClient } from "@/lib/supabase/admin";
import type { PaymentMethod } from "@/components/pos/payment-sheet";

const FALLBACK: PaymentMethod[] = [
  { code: "cash", name: "Cash", requiresProof: false },
  { code: "card", name: "Card", requiresProof: false },
];

export async function loadPaymentMethods(tenantId: string): Promise<PaymentMethod[]> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("payment_methods")
    .select("code, name, requires_proof, sort_order")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (!data || data.length === 0) return FALLBACK;

  return data.map((row) => ({
    code: row.code as PaymentMethod["code"],
    name: row.name as string,
    requiresProof: Boolean(row.requires_proof),
  }));
}

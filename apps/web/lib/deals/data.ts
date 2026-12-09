import { createAdminClient } from "@/lib/supabase/admin";
import type { Deal, DealItem, DealKind } from "@/lib/deals/pricing";

/**
 * Phase 58 — deals ka DB hissa (pure math `pricing.ts` mein).
 *
 * Deals tenant ki rows hain; POS ko sirf **active** deals chahiye (branch ke liye
 * alag nahi — deal poore tenant ki, owner ki marzi).
 */

export type DealRow = Deal & { createdAt: string; updatedAt: string };

type Row = {
  id: string;
  name: string;
  name_ur: string | null;
  kind: DealKind;
  price_minor: number | string | null;
  percent_bps: number | null;
  weekday: number | null;
  starts_minute: number | null;
  ends_minute: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

function toNumber(value: number | string | null): number | null {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function mapDealRow(row: Row, items: DealItem[]): DealRow {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    priceMinor: toNumber(row.price_minor),
    percentBps: row.percent_bps,
    weekday: row.weekday,
    startsMinute: row.starts_minute,
    endsMinute: row.ends_minute,
    isActive: Boolean(row.is_active),
    items,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function loadDeals(
  tenantId: string,
  options: { onlyActive?: boolean } = {},
): Promise<DealRow[]> {
  const admin = createAdminClient();

  let query = admin
    .from("deals")
    .select(
      "id, name, name_ur, kind, price_minor, percent_bps, weekday, starts_minute, ends_minute, is_active, created_at, updated_at",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  if (options.onlyActive) query = query.eq("is_active", true);

  const [{ data: deals }, { data: items }] = await Promise.all([
    query,
    admin.from("deal_items").select("deal_id, item_id, qty").eq("tenant_id", tenantId),
  ]);

  const byDeal = new Map<string, DealItem[]>();
  for (const item of items ?? []) {
    const list = byDeal.get(item.deal_id as string) ?? [];
    list.push({ itemId: item.item_id as string, qty: Number(item.qty ?? 1) });
    byDeal.set(item.deal_id as string, list);
  }

  return ((deals ?? []) as Row[]).map((row) => mapDealRow(row, byDeal.get(row.id) ?? []));
}

/** POS ke liye: sirf wo deals jo is waqt lag sakti hain (window ke andar ya combo). */
export async function loadPosDeals(tenantId: string): Promise<DealRow[]> {
  return loadDeals(tenantId, { onlyActive: true });
}

export async function upsertDeal(input: {
  tenantId: string;
  id?: string | null;
  name: string;
  kind: DealKind;
  priceMinor: number | null;
  percentBps: number | null;
  weekday: number | null;
  startsMinute: number | null;
  endsMinute: number | null;
  isActive: boolean;
  items: DealItem[];
}): Promise<{ id: string | null; error: string | null }> {
  const admin = createAdminClient();

  const payload = {
    tenant_id: input.tenantId,
    name: input.name,
    kind: input.kind,
    price_minor: input.kind === "combo" ? input.priceMinor : null,
    percent_bps: input.kind === "happy_hour" ? input.percentBps : null,
    weekday: input.kind === "happy_hour" ? input.weekday : null,
    starts_minute: input.kind === "happy_hour" ? input.startsMinute : null,
    ends_minute: input.kind === "happy_hour" ? input.endsMinute : null,
    is_active: input.isActive,
  };

  const { data, error } = input.id
    ? await admin.from("deals").update(payload).eq("tenant_id", input.tenantId).eq("id", input.id).select("id").maybeSingle()
    : await admin.from("deals").insert(payload).select("id").maybeSingle();

  if (error || !data) return { id: null, error: error?.message ?? "deal_save_failed" };

  const dealId = data.id as string;

  // Items replace: pehle saaf, phir naye (chhota set hai).
  await admin.from("deal_items").delete().eq("tenant_id", input.tenantId).eq("deal_id", dealId);
  if (input.items.length > 0) {
    await admin.from("deal_items").insert(
      input.items.map((item) => ({
        tenant_id: input.tenantId,
        deal_id: dealId,
        item_id: item.itemId,
        qty: Math.min(Math.max(Math.trunc(item.qty), 1), 99),
      })),
    );
  }

  return { id: dealId, error: null };
}

export async function toggleDeal(tenantId: string, id: string, isActive: boolean): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("deals")
    .update({ is_active: isActive })
    .eq("tenant_id", tenantId)
    .eq("id", id);
  return !error;
}

export async function deleteDeal(tenantId: string, id: string): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin.from("deals").delete().eq("tenant_id", tenantId).eq("id", id);
  return !error;
}

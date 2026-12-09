import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Phase 56 — draft ke rounds order par le jana.
 *
 * POS cart ki har line draft line se aati hai, aur draft line par `sent_round`
 * pehle se hota hai (Phase 52). Order ban jane par wo round `order_items` par
 * stamp hota hai — warna KDS sab kuch ek sath dikhata hai.
 *
 * Tarteeb: `create_order` payload ki tarteeb se hi line_no deta hai, is liye
 * draft line ka index order line ke index se milta hai.
 */

export type DraftRoundRow = { id: string; sent_round: number | null };

/** Draft lines se: lineId → round (pata na ho to 1). */
export function roundsByDraftLine(rows: readonly DraftRoundRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    const round = Number(row.sent_round ?? 1);
    map.set(row.id, Number.isFinite(round) && round >= 1 ? Math.trunc(round) : 1);
  }
  return map;
}

/**
 * Order par rounds stamp karta hai. Agar sab lines round 1 hain to kuch nahi karta
 * (purana behaviour bilkul waisa hi rehta hai). Return: sab se aakhri round.
 */
export async function syncOrderRounds(
  admin: SupabaseClient,
  input: { tenantId: string; orderId: string; draftLineIds: readonly string[] },
): Promise<number> {
  if (input.draftLineIds.length === 0) return 1;

  const { data: draftLines, error } = await admin
    .from("order_draft_lines")
    .select("id, sent_round")
    .eq("tenant_id", input.tenantId)
    .in("id", input.draftLineIds as string[]);

  if (error || !draftLines) return 1;

  const rounds = roundsByDraftLine(draftLines as DraftRoundRow[]);
  const maxRound = Math.max(1, ...[...rounds.values()]);
  if (maxRound <= 1) return 1;

  const { data: orderLines } = await admin
    .from("order_items")
    .select("id, line_no")
    .eq("tenant_id", input.tenantId)
    .eq("order_id", input.orderId)
    .order("line_no", { ascending: true });

  if (!orderLines) return 1;

  const byRound = new Map<number, string[]>();
  orderLines.forEach((line, index) => {
    const draftLineId = input.draftLineIds[index];
    if (!draftLineId) return;
    const round = rounds.get(draftLineId) ?? 1;
    if (round <= 1) return;
    const bucket = byRound.get(round);
    if (bucket) bucket.push(String(line.id));
    else byRound.set(round, [String(line.id)]);
  });

  for (const [round, lineIds] of byRound) {
    await admin.rpc("order_set_line_round", {
      p_tenant: input.tenantId,
      p_order: input.orderId,
      p_line_ids: lineIds,
      p_round: round,
    });
  }

  return maxRound;
}

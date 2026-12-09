import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { createAdminClient } from "@/lib/supabase/admin";
import { BranchPricesPanel, type PriceRow } from "./branch-prices-panel";

export const dynamic = "force-dynamic";

/**
 * Phase 58 — har branch ka apna rate.
 *
 * Base price menu ka hai; branch override sirf us branch par lagta hai. POS par
 * **screen ka number aur receipt dono** isi override se aate hain, warna customer
 * ko Rs 350 dikhta aur bill Rs 400 ka banta.
 *
 * Khali chhor dene ka matlab: base price wapas (row delete).
 */
export default async function BranchPricesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <PageIntro icon="price-tags" title={tr("Branch prices")} hint={tr("Har branch ka apna rate")} />
    );
  }

  const branchId = scope.branches.find((row) => row.id === params.branch)?.id ?? scope.branchId;
  const branchName = scope.branches.find((row) => row.id === branchId)?.name ?? scope.branchName;

  const admin = createAdminClient();

  const [{ data: items }, { data: overrides }] = await Promise.all([
    admin
      .from("menu_items")
      .select("id, name, base_price_minor")
      .eq("tenant_id", scope.tenantId)
      .eq("is_active", true)
      .order("name")
      .limit(500),
    admin
      .from("branch_item_prices")
      .select("item_id, price_minor")
      .eq("tenant_id", scope.tenantId)
      .eq("branch_id", branchId),
  ]);

  const overrideByItem = new Map<string, number>(
    (overrides ?? []).map((row) => [row.item_id as string, Number(row.price_minor)]),
  );

  const rows: PriceRow[] = (items ?? []).map((item) => ({
    itemId: item.id as string,
    name: item.name as string,
    basePriceMinor: Number(item.base_price_minor ?? 0),
    branchPriceMinor: overrideByItem.get(item.id as string) ?? null,
  }));

  const actor = await getActor();
  const canEdit = actor?.role === "owner" || actor?.role === "manager";

  return (
    <div className="space-y-5">
      <PageIntro icon="price-tags" title={tr("Branch prices")} hint={tr("Har branch ka apna rate")} />
      <BranchPricesPanel
        branchId={branchId}
        branches={scope.branches.map((row) => ({ id: row.id, name: row.name }))}
        rows={rows}
        canEdit={canEdit}
      />
    </div>
  );
}

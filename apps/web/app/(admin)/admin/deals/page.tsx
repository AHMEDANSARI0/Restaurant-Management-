import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { tenantHasModule } from "@/lib/modules/guard";
import { ModuleOffCard } from "@/components/modules/module-off-card";
import { loadDeals } from "@/lib/deals/data";
import { createAdminClient } from "@/lib/supabase/admin";
import { DealsPanel, type DealView, type MenuPick } from "./deals-panel";

export const dynamic = "force-dynamic";

/**
 * Phase 58 — deals / combos / happy hour.
 *
 * Ek hi deal chalti hai (best discount), stack nahi hoti — warna do offers jod
 * kar bill 0 ban jata. Happy hour ka waqt tenant ke timezone se dekha jata hai.
 */
export default async function DealsPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return <PageIntro icon="layers" title={tr("Deals")} hint={tr("Combo aur happy hour ka rate")} />;
  }

  const [has, actor] = await Promise.all([tenantHasModule(scope.tenantId, "deals"), getActor()]);

  if (!has) {
    return (
      <div className="space-y-5">
        <PageIntro icon="layers" title={tr("Deals")} hint={tr("Combo aur happy hour ka rate")} />
        <ModuleOffCard name={tr("Deals")} />
      </div>
    );
  }

  const [deals, menu] = await Promise.all([
    loadDeals(scope.tenantId),
    (async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from("menu_items")
        .select("id, name, base_price_minor")
        .eq("tenant_id", scope.tenantId)
        .eq("is_active", true)
        .order("name")
        .limit(500);
      return (data ?? []).map<MenuPick>((row) => ({
        id: row.id as string,
        name: row.name as string,
        priceMinor: Number(row.base_price_minor ?? 0),
      }));
    })(),
  ]);

  const views: DealView[] = deals.map((deal) => ({
    id: deal.id,
    name: deal.name,
    kind: deal.kind,
    priceMinor: deal.priceMinor,
    percentBps: deal.percentBps,
    weekday: deal.weekday,
    startsMinute: deal.startsMinute,
    endsMinute: deal.endsMinute,
    isActive: deal.isActive,
    items: deal.items.map((item) => ({ itemId: item.itemId, qty: item.qty })),
  }));

  const canEdit = actor?.role === "owner" || actor?.role === "manager";

  return (
    <div className="space-y-5">
      <PageIntro icon="layers" title={tr("Deals")} hint={tr("Combo aur happy hour ka rate")} />
      <DealsPanel deals={views} menu={menu} canEdit={canEdit} />
    </div>
  );
}

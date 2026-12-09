import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { tenantHasModule } from "@/lib/modules/guard";
import { ModuleOffCard } from "@/components/modules/module-off-card";
import { giftCardSummary, listGiftCards } from "@/lib/giftcards/data";
import { GiftCardsPanel } from "./gift-cards-panel";

export const dynamic = "force-dynamic";

/**
 * Phase 58 — gift cards ka admin screen.
 *
 * Card ka poora code sirf issue hote waqt ek dafa dikhta hai (physical card par
 * likhne ke liye). Uske baad DB mein hash hi hai — is liye list mein sirf aakhri
 * 4 digits aate hain.
 */
export default async function GiftCardsPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <PageIntro icon="gift-card" title={tr("Gift cards")} hint={tr("Card issue karein, balance dekhein")} />
    );
  }

  const has = await tenantHasModule(scope.tenantId, "gift_cards");

  if (!has) {
    return (
      <div className="space-y-5">
        <PageIntro icon="gift-card" title={tr("Gift cards")} hint={tr("Card issue karein, balance dekhein")} />
        <ModuleOffCard name={tr("Gift cards")} />
      </div>
    );
  }

  const [cards, summary, actor] = await Promise.all([
    listGiftCards(scope.tenantId),
    giftCardSummary(scope.tenantId),
    getActor(),
  ]);

  const canIssue = actor?.role === "owner" || actor?.role === "manager";

  return (
    <div className="space-y-5">
      <PageIntro icon="gift-card" title={tr("Gift cards")} hint={tr("Card issue karein, balance dekhein")} />
      <GiftCardsPanel cards={cards} summary={summary} canIssue={canIssue} />
    </div>
  );
}

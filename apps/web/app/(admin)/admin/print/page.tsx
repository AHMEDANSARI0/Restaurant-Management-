import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { tenantHasModule } from "@/lib/modules/guard";
import { ModuleOffCard } from "@/components/modules/module-off-card";
import { PrintPanel } from "./print-panel";

export const dynamic = "force-dynamic";

/**
 * Phase 58 — printers aur routing.
 *
 * Har station (kitchen, bar, grill, receipt) ka apna printer, fallback printer,
 * aur "KDS band ho to print karo" ka switch. Papier: 58mm, 80mm, label 40×30.
 */
export default async function PrintersPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <PageIntro icon="printer-stack" title={tr("Printers")} hint={tr("Counter, kitchen aur bar ke printer")} />
    );
  }

  const [has, actor] = await Promise.all([
    tenantHasModule(scope.tenantId, "printing"),
    getActor(),
  ]);
  const canEdit = actor?.role === "owner" || actor?.role === "manager";

  return (
    <div className="space-y-5">
      <PageIntro icon="printer-stack" title={tr("Printers")} hint={tr("Counter, kitchen aur bar ke printer")} />
      {has ? (
        <PrintPanel canEdit={canEdit} />
      ) : (
        <ModuleOffCard name={tr("Printing")} />
      )}
    </div>
  );
}

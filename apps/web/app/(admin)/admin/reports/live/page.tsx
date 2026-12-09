import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange } from "@/lib/reports/format";
import { loadLiveBoard } from "@/lib/reports/data";
import { LiveBoardView } from "./live-board";

export const dynamic = "force-dynamic";

/**
 * Phase 55 — live board: aaj ka counter ek nazar mein.
 *
 * Numbers `report_rows` + `report_reconcile` se aate hain (wahi source jo reports
 * use karti hain), is liye board aur report kabhi alag baat nahi karte.
 */
export default async function LiveReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/live");

  const today = todayISO();
  const range = clampRange({ from: params.from ?? today, to: params.to ?? today }, today);

  const board = await loadLiveBoard({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    from: range.from,
    to: range.to,
  });

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="activity" title={tr("Live board")} hint={tr("Abhi ka haal — sale, open orders, tip")} />
      <LiveBoardView initial={board} branchName={scope.branchName} />
    </div>
  );
}

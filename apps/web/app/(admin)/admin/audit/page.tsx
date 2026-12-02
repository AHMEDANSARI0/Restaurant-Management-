import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { resolveAdminScope } from "@/lib/reports/access";
import { PageIntro } from "@/components/page-intro";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { auditTone, describeAuditAction, formatAuditTime, knownActions, loadAuditLog } from "@/lib/audit/data";

export const dynamic = "force-dynamic";

const TONE_ICON = { money: "banknote", menu: "utensils", staff: "id-badge", order: "clipboard", other: "info" } as const;

/**
 * Phase 21 — "Kaun ne kya badla" (audit trail).
 *
 * Kisi bhi cheez ka jawab yahan milta hai: kaun, kab, kya. Technical detail
 * (before/after, IP) band hisse mein — owner ko sirf saaf jumla dikhta hai.
 */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; from?: string; to?: string }>;
}) {
  const tr = await getTr();
  const params = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/audit");

  const rows = await loadAuditLog(scope.tenantId, {
    limit: 100,
    action: params.action ?? null,
    from: params.from ?? null,
    to: params.to ?? null,
  });

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="history" title={tr("Audit log")} hint={tr("Kaun ne kya badla — poora record")} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Filter")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="action" className="text-xs text-muted-foreground">
                {tr("Kya hua")}
              </label>
              <select
                id="action"
                name="action"
                defaultValue={params.action ?? ""}
                className="min-h-[40px] rounded-md border bg-background px-2 text-sm"
              >
                <option value="">{tr("Sab kuch")}</option>
                {knownActions().map((action) => (
                  <option key={action} value={action}>
                    {tr(describeAuditAction(action))}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="from" className="text-xs text-muted-foreground">
                {tr("Se")}
              </label>
              <Input id="from" name="from" type="date" defaultValue={params.from ?? ""} className="min-h-[40px] w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="to" className="text-xs text-muted-foreground">
                {tr("Tak")}
              </label>
              <Input id="to" name="to" type="date" defaultValue={params.to ?? ""} className="min-h-[40px] w-40" />
            </div>
            <Button type="submit" className="min-h-[40px]">
              {tr("Dekhein")}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icon name="history" className="size-4 text-muted-foreground" />
            {tr("{count} entries", { count: rows.length })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon name="info" className="size-4" />
              {tr("Is waqt koi entry nahi")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-col gap-1 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon name={TONE_ICON[auditTone(row.action)]} className="size-4 text-muted-foreground" />
                    <span className="text-sm font-medium">{tr(describeAuditAction(row.action))}</span>
                    {row.entityId && <Badge variant="secondary">{row.entityType}</Badge>}
                    <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                      {formatAuditTime(row.createdAt)}
                    </span>
                  </div>
                  <p className="ps-6 text-xs text-muted-foreground">
                    {row.actorName ?? tr("System")}
                    {row.actorRole ? ` · ${tr(row.actorRole === "owner" ? "Owner" : row.actorRole === "manager" ? "Manager" : row.actorRole === "waiter" ? "Waiter" : row.actorRole === "kitchen" ? "Kitchen" : row.actorRole)}` : ""}
                  </p>
                  {(row.before || row.after || row.ip) && (
                    <details className="ps-6">
                      <summary className="cursor-pointer text-[11px] uppercase tracking-wide text-muted-foreground">
                        {tr("Tafseel (technical)")}
                      </summary>
                      <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-2 text-[11px]">
                        {JSON.stringify({ before: row.before, after: row.after, ip: row.ip }, null, 2)}
                      </pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

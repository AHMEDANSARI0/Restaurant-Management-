import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { formatMoney } from "@/lib/inventory/format";
import { loadClaimQueue } from "@/lib/claims/data";
import { claimTotals, canReconcile, methodLabelKey, waitingLabel, type ClaimRow } from "@/lib/claims/claims";
import { confirmClaimAction, reconcileClaimAction, rejectClaimAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/payment-claims";

const ERRORS: Record<string, string> = {
  needs_manager: "Ye raqam bari hai — sirf cashier / manager confirm karta hai.",
  bill_changed: "Bill badal gaya tha — dawa expire ho gayi, customer se dobara lein.",
  not_pending: "Ye dawa pehle hi decide ho chuki hai.",
  period_locked: "Ye tareekh band period mein hai — pehle period kholna hoga.",
  reason: "Wajah likhein (3 harf se zyada).",
  missing: "Dawa nahi mili.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

const MESSAGES: Record<string, string> = {
  confirmed: "Payment likh di gayi — bill update ho gaya.",
  rejected: "Dawa mana kar di gayi — wajah record ho gayi.",
  reconciled: "Bank statement se mila diya.",
};

function statusBadge(tr: (key: string) => string, status: ClaimRow["status"]) {
  if (status === "pending") return <Badge variant="secondary">{tr("Pending")}</Badge>;
  if (status === "confirmed") return <Badge>{tr("Confirmed")}</Badge>;
  if (status === "rejected") return <Badge variant="destructive">{tr("Rejected")}</Badge>;
  if (status === "expired") return <Badge variant="outline">{tr("Expired")}</Badge>;
  return <Badge variant="outline">{tr("Cancelled")}</Badge>;
}

export default async function PaymentClaimsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  const actor = await getActor();
  if (!scope) redirect(`/login?next=${BASE}`);

  const rows = await loadClaimQueue({ tenantId: scope.tenantId, branchId: scope.branchId, all: true, limit: 100 });
  const pending = rows.filter((row) => row.status === "pending");
  const decided = rows.filter((row) => row.status !== "pending");
  const totals = claimTotals(rows);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="check" title={tr("Payment claims")} hint={tr("Customer ne pay kiya — confirm karein")} />

      {params.ok && MESSAGES[params.ok] && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr(MESSAGES[params.ok])}
        </p>
      )}

      {params.error && ERRORS[params.error] && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[params.error])}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Pending")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.pending}</p>
            <p className="text-xs text-muted-foreground">{formatMoney(totals.pendingMinor, 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Sab se lambi wait")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">
              {waitingLabel(totals.oldestWaitingMinutes)}
            </p>
            <p className="text-xs text-muted-foreground">{tr("customer khara intezaar kar raha hai")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Confirmed")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.confirmed}</p>
            <p className="text-xs text-muted-foreground">{formatMoney(totals.confirmedMinor, 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Bank se match baqi")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.unreconciled}</p>
            <p className="text-xs text-muted-foreground">{tr("statement se mila kar tick karein")}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Pending claims")}</CardTitle>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi dawa pending nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pending.map((row) => (
                <li key={row.id} className="rounded-md border p-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {row.tableLabel ? `${tr("Table")} ${row.tableLabel}` : tr("Takeaway")} · #{row.orderNumber}
                        {statusBadge(tr, row.status)}
                        {row.source === "website" ? <Badge variant="outline">{tr("Website order")}</Badge> : null}
                        {row.amountMinor > row.thresholdMinor && (
                          <Badge variant="destructive">{tr("Manager chahiye")}</Badge>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatMoney(row.amountMinor, 0)} · {tr(methodLabelKey(row.methodCode))} · {row.reference}
                        {row.customerPhone ? ` · ${row.customerPhone}` : ""} · {waitingLabel(row.waitingMinutes)}{" "}
                        {tr("pehle")}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-end gap-2">
                      <form action={confirmClaimAction}>
                        <input type="hidden" name="claimId" value={row.id} />
                        <Button type="submit" className="min-h-[40px]">
                          {tr("Payment mili")}
                        </Button>
                      </form>

                      <form action={rejectClaimAction} className="flex items-end gap-1.5">
                        <input type="hidden" name="claimId" value={row.id} />
                        <div>
                          <Label htmlFor={`reason-${row.id}`} className="text-[11px]">
                            {tr("Wajah")}
                          </Label>
                          <Input
                            id={`reason-${row.id}`}
                            name="reason"
                            required
                            maxLength={200}
                            placeholder={tr("screenshot match nahi")}
                            className="mt-0.5 h-9 w-44"
                          />
                        </div>
                        <Button type="submit" variant="outline" className="min-h-[36px]">
                          {tr("Nahi mili")}
                        </Button>
                      </form>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Recent")}</CardTitle>
        </CardHeader>
        <CardContent>
          {decided.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi kuch nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {decided.slice(0, 40).map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-1.5 text-sm">
                  <span className="flex items-center gap-2">
                    {statusBadge(tr, row.status)}
                    <span className="text-muted-foreground">
                      {row.tableLabel ? `${tr("Table")} ${row.tableLabel}` : tr("Takeaway")} · #{row.orderNumber}
                    </span>
                    <span className="tabular-nums">{formatMoney(row.amountMinor, 0)}</span>
                  </span>

                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      {row.reference} · {tr(methodLabelKey(row.methodCode))}
                    </span>
                    {row.decisionReason && <span>· {row.decisionReason}</span>}
                    {row.status === "confirmed" &&
                      (row.reconciledAt ? (
                        <Badge variant="outline">{tr("Bank se mila")}</Badge>
                      ) : canReconcile(actor?.role ?? "") ? (
                        <form action={reconcileClaimAction}>
                          <input type="hidden" name="claimId" value={row.id} />
                          <Button type="submit" variant="outline" className="min-h-[32px] px-2 text-xs">
                            {tr("Bank se mila")}
                          </Button>
                        </form>
                      ) : null)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {tr(
          "Yaad rakhein: claim paisa nahi — paisa sirf us waqt likhta hai jab aap confirm karein. Screenshot dikhne par hi confirm karein aur TID bank statement se milayein.",
        )}
      </p>
    </div>
  );
}

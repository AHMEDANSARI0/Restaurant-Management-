import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { creditTotal, loadCreditNotes } from "@/lib/platform/offboarding";
import { priceLabel } from "@/lib/billing/plan";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requestOffboardAction } from "./actions";

export const dynamic = "force-dynamic";

/** 47.5 — mera data (export), maaf ki gayi raqam, aur account band karne ki darkhwast. */
export default async function MyDataPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/data");

  const notes = await loadCreditNotes(scope.tenantId);

  return (
    <div className="space-y-4">
      <PageIntro icon="database" title={tr("Mera data")} hint={tr("Backup, credit note, account band")} />

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Darkhwast bhej di gayi.")}</p>
      ) : null}
      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua — dobara koshish karein.")}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tr("Apna data lein")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            {tr("Menu, staff, branches, invoices aur orders ka summary — aik JSON file mein.")}
          </p>
          <a href="/api/admin/export/bundle" className="underline">
            {tr("JSON download karein")}
          </a>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Maaf ki gayi raqam")} ({notes.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {notes.length === 0 ? <p className="text-muted-foreground">{tr("Koi credit note nahi.")}</p> : null}
          {notes.length > 0 ? (
            <p className="text-sm">
              {tr("Total")}: <span className="font-medium">{priceLabel(creditTotal(notes))}</span>
            </p>
          ) : null}
          {notes.map((note) => (
            <div key={note.id} className="flex flex-wrap items-center gap-2 border-b pb-1 last:border-0">
              <Badge variant="secondary">{tr(note.kind)}</Badge>
              <span className="font-medium">{priceLabel(note.amountMinor)}</span>
              <span className="text-xs text-muted-foreground">{note.reason}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(note.createdAt).toLocaleDateString("en-PK")}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Account band karna hai?")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            {tr("Hum khud band karte hain taake ghalti se record na jaye. Wajah likhein — platform team rabta karegi.")}
          </p>
          <form action={requestOffboardAction} className="flex flex-wrap items-start gap-2">
            <textarea
              name="reason"
              required
              rows={2}
              maxLength={500}
              placeholder={tr("Wajah")}
              className="min-h-[60px] flex-1 rounded-md border bg-background px-2 py-2 text-sm"
            />
            <Button type="submit" variant="outline" className="min-h-[40px]">
              {tr("Darkhwast bhejein")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

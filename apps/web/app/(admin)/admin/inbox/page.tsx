import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadInbox } from "@/lib/website/data";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { handleInboxAction } from "./actions";

export const dynamic = "force-dynamic";

/** Phase 46.6 — website ka contact form seedha yahan aata hai. */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inbox");

  const messages = await loadInbox(scope.tenantId);
  const pending = messages.filter((row) => row.status === "new").length;

  return (
    <div className="space-y-4">
      <PageIntro icon="mail" title={tr("Inbox")} hint={tr("Website se aaye paigham")} />

      {params.saved ? (
        <p className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          {tr("Paigham update ho gaya.")}
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{tr("Update nahi hua.")}</p>
      ) : null}

      <p className="text-sm text-muted-foreground">
        {tr("{pending} naye paigham", { pending: String(pending) })}
      </p>

      {messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tr("Abhi koi paigham nahi aya.")}</p>
      ) : (
        <div className="space-y-3">
          {messages.map((message) => (
            <Card key={message.id}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{message.name}</span>
                  <span className="text-muted-foreground" dir="ltr">
                    {message.phone}
                  </span>
                  <span className="ms-auto text-xs font-normal text-muted-foreground">
                    {message.status} · {message.createdAt.slice(0, 16).replace("T", " ")}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p>{message.message}</p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`https://wa.me/${message.phone.replace(/[^0-9]/g, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] rounded-md border px-3 py-2 text-xs"
                  >
                    {tr("WhatsApp par jawab")}
                  </a>
                  <form action={handleInboxAction}>
                    <input type="hidden" name="id" value={message.id} />
                    <Button type="submit" name="status" value="handled" className="min-h-[40px] text-xs">
                      {tr("Ho gaya")}
                    </Button>
                  </form>
                  <form action={handleInboxAction}>
                    <input type="hidden" name="id" value={message.id} />
                    <Button type="submit" name="status" value="spam" variant="outline" className="min-h-[40px] text-xs">
                      {tr("Spam")}
                    </Button>
                  </form>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

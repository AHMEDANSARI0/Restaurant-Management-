import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadAnnouncements, loadTickets, needsReply, ticketAge } from "@/lib/platform/support";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { openTicketAction, replyTicketAction } from "./actions";

export const dynamic = "force-dynamic";

const LEVEL_TEXT: Record<string, string> = {
  info: "Khabar",
  warning: "Zaroori",
  maintenance: "Maintenance",
};

/** Phase 47.3 — support se baat + platform ki announcements. */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/support");

  const [tickets, announcements] = await Promise.all([
    loadTickets({ tenantId: scope.tenantId }),
    loadAnnouncements(),
  ]);

  return (
    <div className="space-y-4">
      <PageIntro icon="lifebuoy" title={tr("Madad")} hint={tr("Support se baat, platform ke paigham")} />

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Save ho gaya")}</p>
      ) : null}
      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua — dobara koshish karein.")}
        </p>
      ) : null}

      {announcements.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Platform ke paigham")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {announcements.map((item) => (
              <div key={item.id} className="rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.title}</span>
                  <Badge variant={item.level === "info" ? "secondary" : "destructive"}>
                    {tr(LEVEL_TEXT[item.level] ?? item.level)}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tr("Naya sawal")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={openTicketAction} className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs sm:col-span-2">
              <span className="text-muted-foreground">{tr("Mauzoo")}</span>
              <input
                name="subject"
                required
                maxLength={120}
                className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
              />
            </label>
            <label className="text-xs sm:col-span-2">
              <span className="text-muted-foreground">{tr("Tafseel")}</span>
              <textarea
                name="body"
                required
                rows={3}
                maxLength={2000}
                className="mt-1 w-full rounded-md border bg-background px-2 py-2"
              />
            </label>
            <div>
              <Button type="submit" className="min-h-[40px]">
                {tr("Bhejein")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Mere tickets")} ({tickets.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {tickets.length === 0 ? <p className="text-muted-foreground">{tr("Abhi koi ticket nahi.")}</p> : null}
          {tickets.map((ticket) => (
            <div key={ticket.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{ticket.subject}</span>
                <Badge variant={needsReply(ticket) ? "destructive" : "secondary"}>{ticket.status}</Badge>
                <span className="text-xs text-muted-foreground">{ticketAge(ticket.createdAt)}</span>
              </div>
              {ticket.body ? <p className="mt-1 text-muted-foreground">{ticket.body}</p> : null}

              {ticket.messages.length > 0 ? (
                <ul className="mt-2 space-y-1 border-s-2 ps-2">
                  {ticket.messages.map((message) => (
                    <li key={message.id}>
                      <span className="text-xs font-medium">
                        {message.author === "platform" ? tr("Support") : tr("Aap")}:
                      </span>{" "}
                      <span className="text-muted-foreground">{message.body}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {ticket.status !== "closed" ? (
                <form action={replyTicketAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <input
                    name="body"
                    required
                    maxLength={2000}
                    placeholder={tr("Jawab likhein")}
                    className="min-h-[36px] flex-1 rounded-md border bg-background px-2 text-xs"
                  />
                  <Button type="submit" size="sm" variant="outline" className="min-h-[36px] text-xs">
                    {tr("Bhejein")}
                  </Button>
                </form>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

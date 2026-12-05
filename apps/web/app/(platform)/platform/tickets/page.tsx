import Link from "next/link";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadTickets } from "@/lib/platform/support";
import { replyTicketAction, setTicketStatusAction } from "../actions";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/billing", label: "Money" },
  { href: "/platform/tickets", label: "Support" },
  { href: "/platform/announcements", label: "Announcements" },
];

/** 47.1 — owners ki darkhwastein (plan upgrade, madad). */
export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";
  const status = ["open", "waiting", "closed", "all"].includes(params.status ?? "") ? params.status! : "open";
  const tickets = await loadTickets({
    status: status === "all" ? null : (status as "open" | "waiting" | "closed"),
  });

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{tr("Support")}</h1>
          {["open", "waiting", "closed", "all"].map((tab) => (
            <Link
              key={tab}
              href={`/platform/tickets?status=${tab}`}
              className={
                tab === status
                  ? "rounded-full border border-primary bg-primary px-2.5 py-1 text-xs text-primary-foreground"
                  : "rounded-full border px-2.5 py-1 text-xs text-muted-foreground"
              }
            >
              {tr(tab)}
            </Link>
          ))}
        </div>

        {params.saved ? (
          <p className="rounded-md bg-muted p-3 text-sm" role="status">
            {tr("Save ho gaya")}
          </p>
        ) : null}
        {params.error ? (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {tr("Nahi hua")}
          </p>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>
              {tickets.length} {tr("darkhwastein")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {tickets.length === 0 ? <p className="text-muted-foreground">{tr("Is list mein kuch nahi.")}</p> : null}
            {tickets.map((ticket) => (
              <div key={ticket.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{ticket.subject}</span>
                  <Badge variant="outline">{ticket.priority}</Badge>
                  <Badge variant="secondary">{ticket.source}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {new Date(ticket.createdAt).toLocaleString("en-PK")}
                  </span>
                  <Link href={`/platform/tenants/${ticket.tenantId}`} className="text-xs underline">
                    {tr("tenant")}
                  </Link>
                </div>
                {ticket.body ? <p className="mt-1 text-muted-foreground">{ticket.body}</p> : null}
                {ticket.messages.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-s-2 ps-2">
                    {ticket.messages.map((message) => (
                      <li key={message.id}>
                        <span className="text-xs font-medium">
                          {message.author === "platform" ? tr("Platform") : tr("Owner")}:
                        </span>{" "}
                        <span className="text-muted-foreground">{message.body}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <form action={replyTicketAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <input type="hidden" name="tenantId" value={ticket.tenantId} />
                  <input
                    name="body"
                    required
                    maxLength={2000}
                    placeholder={tr("Jawab likhein")}
                    className="min-h-[32px] flex-1 rounded-md border bg-background px-2 text-xs"
                  />
                  <Button type="submit" size="sm" variant="outline" className="min-h-[32px] text-xs">
                    {tr("Jawab bhejein")}
                  </Button>
                </form>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(["open", "waiting", "closed"] as const)
                    .filter((next) => next !== ticket.status)
                    .map((next) => (
                      <form action={setTicketStatusAction} key={next}>
                        <input type="hidden" name="ticketId" value={ticket.id} />
                        <input type="hidden" name="tenantId" value={ticket.tenantId} />
                        <input type="hidden" name="status" value={next} />
                        <Button type="submit" size="sm" variant="outline" className="min-h-[32px] text-xs">
                          {tr(next)}
                        </Button>
                      </form>
                    ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

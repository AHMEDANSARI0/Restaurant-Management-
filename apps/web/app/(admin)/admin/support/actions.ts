"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { openTicket, replyToTicket } from "@/lib/platform/support";

const BASE = "/admin/support";

/** 47.3 — owner naya ticket kholta hai. */
export async function openTicketAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const subject = String(formData.get("subject") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  if (subject.length < 3 || body.length < 3) redirect(`${BASE}?error=input`);

  const result = await openTicket({ tenantId: scope.tenantId, subject, body, source: "app" });
  if (!result.ok) redirect(`${BASE}?error=open`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "support.ticket_opened",
    entityType: "support_ticket",
    entityId: scope.tenantId,
    after: { subject },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=opened`);
}

/** 47.3 — owner support ke jawab ka jawab deta hai. */
export async function replyTicketAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const ticketId = String(formData.get("ticketId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!ticketId || body.length < 2) redirect(`${BASE}?error=input`);

  const result = await replyToTicket({
    tenantId: scope.tenantId,
    ticketId,
    author: "tenant",
    body,
  });

  if (!result.ok) redirect(`${BASE}?error=${result.error ?? "reply"}`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "support.ticket_replied",
    entityType: "support_ticket",
    entityId: ticketId,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=reply`);
}

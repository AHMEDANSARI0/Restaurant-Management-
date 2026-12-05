"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";
import { setTenantPlan, setTicketStatus } from "@/lib/platform/data";
import { replyToTicket } from "@/lib/platform/support";
import { createCreditNote, offboardTenant, CREDIT_KINDS } from "@/lib/platform/offboarding";
import { generateInvoice, logDunning, payInvoice, PAYMENT_METHODS, type PaymentMethod } from "@/lib/billing/invoices";

const PLATFORM = "/platform";

const STATUSES = ["trial", "active", "past_due", "suspended", "cancelled"] as const;
type PlanStatus = (typeof STATUSES)[number];

function isPlanStatus(value: string): value is PlanStatus {
  return (STATUSES as readonly string[]).includes(value);
}

export async function setTenantStatusAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!tenantId || !["active", "suspended", "trial", "cancelled"].includes(status)) {
    redirect(`${PLATFORM}?error=invalid`);
  }

  const admin = createAdminClient();
  const { data: before } = await admin.from("tenants").select("status").eq("id", tenantId).single();

  await admin.from("tenants").update({ status }).eq("id", tenantId);

  await writeAudit({
    tenantId,
    action: "platform.tenant_status",
    entityType: "tenant",
    entityId: tenantId,
    before,
    after: { status },
  });

  revalidatePath(PLATFORM);
  redirect(`${PLATFORM}?saved=status-updated`);
}

/** 47.1 — plan badlo (limits + grace DB khud set karta hai). */
export async function setPlanAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const planCode = String(formData.get("planCode") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim().slice(0, 200);
  const back = String(formData.get("back") ?? PLATFORM);

  if (!tenantId || !planCode || !isPlanStatus(status)) {
    redirect(`${back}?error=plan`);
  }

  const before = await createAdminClient().rpc("tenant_plan", { p_tenant: tenantId });
  const result = await setTenantPlan({ tenantId, planCode, status, note: note || null });

  if (!result.ok) {
    redirect(`${back}?error=assign`);
  }

  await writeAudit({
    tenantId,
    action: "platform.plan_changed",
    entityType: "subscription",
    entityId: tenantId,
    before: before.data ?? null,
    after: { planCode, status },
  });

  revalidatePath(PLATFORM);
  redirect(`${back}?saved=plan`);
}

/** 47.1 — support ticket ka status. */
export async function setTicketStatusAction(formData: FormData): Promise<void> {
  const ticketId = String(formData.get("ticketId") ?? "");
  const status = String(formData.get("status") ?? "");
  const tenantId = String(formData.get("tenantId") ?? "");

  if (!ticketId || !["open", "waiting", "closed"].includes(status)) {
    redirect(`${PLATFORM}/tickets?error=invalid`);
  }

  const ok = await setTicketStatus(ticketId, status as "open" | "waiting" | "closed");
  if (!ok) redirect(`${PLATFORM}/tickets?error=save`);

  if (tenantId) {
    await writeAudit({
      tenantId,
      action: "platform.ticket_status",
      entityType: "support_ticket",
      entityId: ticketId,
      after: { status },
    });
  }

  revalidatePath(`${PLATFORM}/tickets`);
  redirect(`${PLATFORM}/tickets?saved=1`);
}

/** 47.2 — invoice banao (us mahine ki, idempotent). */
export async function generateInvoiceAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const periodStart = String(formData.get("periodStart") ?? "").trim();
  const dueDays = Number.parseInt(String(formData.get("dueDays") ?? "7"), 10);
  const back = String(formData.get("back") ?? PLATFORM);

  if (!tenantId) redirect(`${back}?error=tenant`);

  const result = await generateInvoice({
    tenantId,
    periodStart: periodStart || null,
    dueDays: Number.isFinite(dueDays) ? Math.min(Math.max(dueDays, 0), 60) : 7,
  });

  if (!result.ok) redirect(`${back}?error=${result.error ?? "invoice"}`);

  await writeAudit({
    tenantId,
    action: "billing.invoice_generated",
    entityType: "subscription_invoice",
    entityId: result.id ?? tenantId,
    after: { periodStart: periodStart || "current", dueDays },
  });

  revalidatePath(back);
  redirect(`${back}?saved=invoice`);
}

/** 47.2 — paisa mila: invoice paid (paisa sirf yahan se "paid" hota hai). */
export async function payInvoiceAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const invoiceId = String(formData.get("invoiceId") ?? "");
  const method = String(formData.get("method") ?? "cash");
  const reference = String(formData.get("reference") ?? "").trim().slice(0, 80);
  const back = String(formData.get("back") ?? PLATFORM);

  if (!tenantId || !invoiceId) redirect(`${back}?error=invoice`);
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) redirect(`${back}?error=method`);

  const result = await payInvoice({
    tenantId,
    invoiceId,
    method: method as PaymentMethod,
    reference: reference || null,
  });

  if (!result.ok) redirect(`${back}?error=${result.error ?? "pay"}`);

  await writeAudit({
    tenantId,
    action: "billing.invoice_paid",
    entityType: "subscription_invoice",
    entityId: invoiceId,
    after: { method, reference: reference || null, alreadyPaid: result.alreadyPaid ?? false },
  });

  revalidatePath(back);
  redirect(`${back}?saved=paid`);
}

/** 47.2 — yaad dilana (WhatsApp / call) record karo. */
export async function logDunningAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const invoiceId = String(formData.get("invoiceId") ?? "");
  const channel = String(formData.get("channel") ?? "whatsapp");
  const outcome = String(formData.get("outcome") ?? "sent");

  if (!tenantId || !invoiceId) redirect(`${PLATFORM}/billing?error=invoice`);
  if (!["whatsapp", "email", "call", "sms"].includes(channel)) redirect(`${PLATFORM}/billing?error=channel`);

  const result = await logDunning({
    tenantId,
    invoiceId,
    channel: channel as "whatsapp" | "email" | "call" | "sms",
    outcome: ["sent", "no_answer", "promised", "wrong_number"].includes(outcome)
      ? (outcome as "sent" | "no_answer" | "promised" | "wrong_number")
      : "sent",
  });

  if (!result.ok) redirect(`${PLATFORM}/billing?error=log`);

  await writeAudit({
    tenantId,
    action: "billing.dunning_logged",
    entityType: "subscription_invoice",
    entityId: invoiceId,
    after: { channel, outcome },
  });

  revalidatePath(`${PLATFORM}/billing`);
  redirect(`${PLATFORM}/billing?saved=dunning`);
}

/** 47.3 — platform ticket par jawab bhejta hai (tenant ko /admin/support par dikhta hai). */
export async function replyTicketAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const ticketId = String(formData.get("ticketId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!tenantId || !ticketId || body.length < 2) redirect(`/platform/tickets?error=input`);

  const result = await replyToTicket({ tenantId, ticketId, author: "platform", body });
  if (!result.ok) redirect(`/platform/tickets?error=${result.error ?? "reply"}`);

  await writeAudit({
    tenantId,
    action: "support.ticket_replied",
    entityType: "support_ticket",
    entityId: ticketId,
    after: { author: "platform" },
  });

  revalidatePath("/platform/tickets");
  revalidatePath("/admin/support");
  redirect(`/platform/tickets?saved=reply`);
}

/** 47.5 — paisa wapas / maaf (credit note). Ye record hai — koi automatic transfer nahi. */
export async function creditNoteAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const back = String(formData.get("back") ?? PLATFORM);
  const invoiceId = String(formData.get("invoiceId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const kind = String(formData.get("kind") ?? "refund");
  const method = String(formData.get("method") ?? "").trim();
  const amountMinor = Math.round(Number(formData.get("amount") ?? 0) * 100);

  if (!tenantId || !Number.isFinite(amountMinor) || amountMinor <= 0 || reason.length < 3) {
    redirect(`${back}?error=input`);
  }
  if (!CREDIT_KINDS.includes(kind as (typeof CREDIT_KINDS)[number])) redirect(`${back}?error=kind`);

  const result = await createCreditNote({
    tenantId,
    invoiceId: invoiceId || null,
    amountMinor,
    kind: kind as (typeof CREDIT_KINDS)[number],
    reason,
    method: method || null,
  });

  if (!result.ok) redirect(`${back}?error=${result.error ?? "credit"}`);

  await writeAudit({
    tenantId,
    action: "billing.credit_note",
    entityType: "credit_note",
    entityId: result.id ?? tenantId,
    after: { amountMinor, kind },
  });

  revalidatePath(back);
  revalidatePath("/admin/data");
  redirect(`${back}?saved=credit`);
}

/** 47.5 — account band (anonymise / wipe). Slug confirm ke bina wipe nahi chalta. */
export async function offboardTenantAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const mode = String(formData.get("mode") ?? "anonymise");
  const reason = String(formData.get("reason") ?? "").trim();
  const confirmSlug = String(formData.get("confirmSlug") ?? "").trim();

  if (!tenantId || reason.length < 3) redirect(`${PLATFORM}/tenants/${tenantId}?error=reason`);
  if (mode !== "anonymise" && mode !== "wipe") redirect(`${PLATFORM}/tenants/${tenantId}?error=mode`);

  const result = await offboardTenant({ tenantId, mode, reason, confirmSlug });
  if (!result.ok) redirect(`${PLATFORM}/tenants/${tenantId}?error=${result.error ?? "offboard"}`);

  await writeAudit({
    tenantId,
    action: "tenant.offboarded",
    entityType: "tenant",
    entityId: tenantId,
    after: { mode, deleted: Boolean(result.deleted) },
  });

  revalidatePath(`${PLATFORM}/tenants/${tenantId}`);
  revalidatePath(PLATFORM);
  redirect(`${PLATFORM}?saved=${mode}`);
}

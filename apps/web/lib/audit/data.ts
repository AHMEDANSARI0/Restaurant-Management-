import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 21 — "kaun ne kya badla" (audit trail).
 *
 * Owner ko kisi technical log ki zaroorat nahi — usay saaf English/Urdu mein
 * jumla chahiye: "Ali ne menu item ki price badli". Is liye action codes
 * (`menu.item_updated`) ka aam-bol-chaal wala matlab yahan map hota hai.
 */

export type AuditRow = {
  id: string;
  createdAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  ip: string | null;
  before: unknown;
  after: unknown;
};

/** action code -> aam-bol-chaal wala jumla (dictionary key). */
const ACTION_LABELS: Record<string, string> = {
  "order.created": "New order",
  "order.addon_created": "Add-on order",
  "payable.bill_created": "Supplier bill added",
  "payable.payment_recorded": "Supplier payment recorded",
  "payable.bill_voided": "Supplier bill cancelled",
  "period.closed": "Accounting period closed",
  "period.reopened": "Accounting period reopened",
  "claim.confirmed": "Customer payment claim confirmed",
  "claim.rejected": "Customer payment claim rejected",
  "claim.reconciled": "Customer payment claim matched with bank",
  "credit_note.created": "Supplier credit note created",
  "credit_note.voided": "Supplier credit note voided",
  "recurring.created": "Recurring expense created",
  "recurring.posted": "Recurring expenses posted",
  "petty.box_saved": "Petty cash box saved",
  "petty.spent": "Petty cash spent",
  "petty.topped_up": "Petty cash topped up",
  "fiscal.config_saved": "Fiscal settings saved",
  "fiscal.invoice_issued": "Fiscal invoice issued",
  "fiscal.fbr_marked": "FBR status updated",
  "order.status_changed": "Order status changed",
  "kds.course_fired": "Next course fired",
  "kds.stage_changed": "Kitchen stage changed",
  "kds.rush_on": "Rush flag on",
  "kds.rush_off": "Rush flag off",
  "order.voided": "Order cancelled",
  "payment.recorded": "Payment received",
  "refund.recorded": "Money refunded",
  "refund.voided": "Refund cancelled",
  "shift.opened": "Cash shift started",
  "shift.closed": "Cash shift closed",
  "day.closed": "Business day closed",
  "menu.item_created": "Menu item added",
  "menu.item_updated": "Menu item changed",
  "menu.item_archived": "Menu item removed",
  "menu.category_created": "Menu category added",
  "menu.category_updated": "Menu category changed",
  "menu.category_archived": "Menu category removed",
  "discount.created": "Discount code created",
  "staff.create": "Staff member added",
  "staff.pin_login": "Staff logged in with PIN",
  "branch.create": "Branch added",
  "branch.update": "Branch changed",
  "branch.members": "Branch staff changed",
  "settings.draft": "Settings saved as draft",
  "settings.publish": "Settings published",
  "settings.rollback": "Settings rolled back",
  "security.settings_updated": "Security settings changed",
  "staff.quick_switch": "Till handed to another staff member",
  "notifications.settings_saved": "Notification settings saved",
  "campaign.created": "Campaign created",
  "campaign.dispatched": "Campaign sent",
  "campaign.cancelled": "Campaign cancelled",
  "qr.token_rotated": "QR code renewed",
  "table.created": "Table added",
  "table.updated": "Table changed",
  "table.archived": "Table closed",
  "table.restored": "Table reopened",
  "table.qr_rotated": "Table QR renewed",
  "table.waiter_assigned": "Table given to a waiter",
  "table.waiter_cleared": "Waiter removed from table",
  "table.moved": "Orders moved to another table",
  "table.merged": "Two tables joined",
  "reservation.created": "Reservation booked",
  "reservation.status": "Reservation status changed",
  "waitlist.added": "Guest added to waiting list",
  "waitlist.status": "Waiting list status changed",
  "table.session_opened": "Table session opened",
  "table.session_closed": "Table session closed",
  "delivery.assign": "Delivery rider assigned",
  "delivery.status": "Delivery status changed",
  "delivery.zone_created": "Delivery zone added",
  "delivery.zone_updated": "Delivery zone changed",
  "delivery.zone_removed": "Delivery zone removed",
  "platform.tenant_status": "Account status changed",
  "website.page_created": "Website page created",
  "website.page_updated": "Website page changed",
  "website.page_deleted": "Website page removed",
  "website.section_added": "Website section added",
  "website.section_updated": "Website section changed",
  "website.section_visibility": "Website section shown or hidden",
  "website.section_moved": "Website section reordered",
  "website.section_removed": "Website section removed",
  "website.page_published": "Website page published",
  "website.page_scheduled": "Website page scheduled",
  "website.page_rollback": "Website page rolled back",
  "website.branding_save": "Website branding changed",
  "website.demo_reset": "Demo website reset",
  "billing.upgrade_requested": "Plan upgrade requested",
  "platform.plan_changed": "Plan changed (platform)",
  "platform.ticket_status": "Support ticket updated",
  "billing.invoice_generated": "Subscription invoice generated",
  "billing.invoice_paid": "Subscription invoice paid",
  "billing.dunning_logged": "Payment reminder logged",
  "support.ticket_opened": "Support ticket opened",
  "support.ticket_replied": "Support ticket answered",
  "platform.announcement_saved": "Platform announcement published",
  "onboarding.dismissed": "Onboarding checklist dismissed",
  "billing.credit_note": "Credit note created (refund / discount)",
  "tenant.offboarded": "Tenant offboarded (anonymise / wipe)",
  "tenant.offboard_requested": "Tenant asked to close the account",
  "tenant.data_exported": "Tenant data exported",
  "khata.limit_set": "Khata limit changed",
  "khata.charge": "Credit given on khata",
  "khata.payment": "Khata payment received",
  "khata.writeoff": "Khata amount written off",
  "menu.photo_save": "Dish photo added",
  "website.review_moderated": "Guest review moderated",
  "website.message_handled": "Website message handled",
};

/**
 * Action ka label. Naya action code ho aur yahan list na ho to bhi screen par
 * kuch samajh aane wala dikhe (dots hata kar spaces).
 */
export function describeAuditAction(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const guess = action.replace(/[._]/g, " ").trim();
  return guess.charAt(0).toUpperCase() + guess.slice(1);
}

/** Kis qism ki cheez chhui gayi — icon/tone ke liye. */
export function auditTone(action: string): "money" | "menu" | "staff" | "order" | "other" {
  if (action.startsWith("payment") || action.startsWith("refund") || action.startsWith("day.") || action.startsWith("shift.")) {
    return "money";
  }
  if (action.startsWith("menu") || action.startsWith("discount")) return "menu";
  if (action.startsWith("staff") || action.startsWith("branch")) return "staff";
  if (action.startsWith("order") || action.startsWith("table")) return "order";
  return "other";
}

export function knownActions(): string[] {
  return Object.keys(ACTION_LABELS).sort();
}

/** Kis din ka hisaab — table mein tareekh + waqt ek saath. */
export function formatAuditTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export async function loadAuditLog(
  tenantId: string,
  options: { limit?: number; action?: string | null; from?: string | null; to?: string | null } = {},
): Promise<AuditRow[]> {
  const supabase = createAdminClient();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 300);

  let query = supabase
    .from("audit_log")
    .select("id, created_at, action, entity_type, entity_id, actor_id, ip, before, after")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (options.action) query = query.eq("action", options.action);
  if (options.from) query = query.gte("created_at", `${options.from}T00:00:00`);
  if (options.to) query = query.lte("created_at", `${options.to}T23:59:59`);

  const { data } = await query;
  const rows = data ?? [];

  // Naam ek hi query mein (chhota tenant, 50 profile se zyada nahi hote).
  const actorIds = [...new Set(rows.map((row) => row.actor_id).filter(Boolean))] as string[];
  const names = new Map<string, { name: string | null; role: string | null }>();
  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name, role")
      .in("id", actorIds);
    for (const profile of profiles ?? []) {
      names.set(profile.id as string, {
        name: (profile.full_name as string | null) ?? null,
        role: (profile.role as string | null) ?? null,
      });
    }
  }

  return rows.map((row) => ({
    id: row.id as string,
    createdAt: row.created_at as string,
    action: row.action as string,
    entityType: row.entity_type as string,
    entityId: (row.entity_id as string | null) ?? null,
    actorId: (row.actor_id as string | null) ?? null,
    actorName: row.actor_id ? (names.get(row.actor_id as string)?.name ?? null) : null,
    actorRole: row.actor_id ? (names.get(row.actor_id as string)?.role ?? null) : null,
    ip: (row.ip as string | null) ?? null,
    before: row.before,
    after: row.after,
  }));
}

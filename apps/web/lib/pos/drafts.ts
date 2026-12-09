import { createAdminClient } from "@/lib/supabase/admin";
import { planSendRound } from "@/lib/pos/send-rules";
import {
  DraftRuleError,
  activeLines,
  draftSubtotalMinor,
  validateVoid,
  type DraftLine,
  type DraftStatus,
  type DraftSummary,
} from "@/lib/pos/draft-state";

export type DraftRecord = DraftSummary & {
  branchId: string;
  businessDate: string;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  createdBy: string | null;
  convertedOrderId: string | null;
  /** Phase 52 — kitne round kitchen ja chuke hain. */
  sentRounds: number;
  isTraining: boolean;
  lines: DraftLine[];
};

type DraftRow = {
  id: string;
  tenant_id: string;
  branch_id: string;
  business_date: string;
  status: DraftStatus;
  order_type: string;
  table_label: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  notes: string | null;
  label: string | null;
  device_id: string | null;
  created_by: string | null;
  row_version: number;
  lock_expires_at: string | null;
  converted_order_id: string | null;
  sent_rounds?: number | null;
  is_training?: boolean | null;
  updated_at: string;
  created_at: string;
};

type LineRow = {
  id: string;
  item_id: string | null;
  name: string;
  unit_price_minor: number;
  quantity_milli: number;
  modifiers: DraftLine["modifiers"];
  notes: string | null;
  course: number | null;
  seat: number | null;
  line_discount_minor: number;
  status: "active" | "voided";
  void_reason: string | null;
  void_manager_pin: boolean;
  sent_round?: number | null;
  sent_at?: string | null;
};

export class DraftConflictError extends Error {
  readonly serverVersion: number;
  constructor(serverVersion: number) {
    super(`draft version conflict (server ${serverVersion})`);
    this.name = "DraftConflictError";
    this.serverVersion = serverVersion;
  }
}

function toLine(row: LineRow): DraftLine {
  return {
    id: row.id,
    itemId: row.item_id,
    name: row.name,
    unitPriceMinor: Number(row.unit_price_minor),
    quantityMilli: Number(row.quantity_milli),
    modifiers: row.modifiers ?? [],
    notes: row.notes,
    course: row.course,
    seat: row.seat,
    lineDiscountMinor: Number(row.line_discount_minor),
    status: row.status,
    voidReason: row.void_reason,
    voidManagerPin: row.void_manager_pin,
    sentRound: row.sent_round ?? null,
    sentAt: row.sent_at ?? null,
  };
}

async function logEvent(input: {
  tenantId: string;
  draftId: string;
  lineId?: string | null;
  event: string;
  payload?: Record<string, unknown>;
  actor?: string | null;
}): Promise<void> {
  const admin = createAdminClient();
  await admin.from("order_line_events").insert({
    tenant_id: input.tenantId,
    draft_id: input.draftId,
    line_id: input.lineId ?? null,
    event: input.event,
    payload: input.payload ?? {},
    actor: input.actor ?? null,
  });
}

export async function createDraft(input: {
  tenantId: string;
  branchId: string;
  businessDate: string;
  profileId: string | null;
  deviceId: string;
  orderType: "dine_in" | "takeaway" | "delivery" | "pickup";
  tableId?: string | null;
  tableLabel?: string | null;
  label?: string | null;
  isTraining?: boolean;
}): Promise<{ id: string; rowVersion: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("order_drafts")
    .insert({
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      business_date: input.businessDate,
      order_type: input.orderType,
      table_id: input.tableId ?? null,
      table_label: input.tableLabel ?? null,
      label: input.label ?? null,
      device_id: input.deviceId,
      created_by: input.profileId,
      is_training: input.isTraining ?? false,
      lock_expires_at: new Date(Date.now() + 120_000).toISOString(),
    })
    .select("id, row_version")
    .single();

  if (error || !data) throw new DraftRuleError(error?.message ?? "draft create failed");
  await logEvent({
    tenantId: input.tenantId,
    draftId: data.id as string,
    event: "draft_created",
    payload: { deviceId: input.deviceId, orderType: input.orderType },
    actor: input.profileId,
  });
  return { id: data.id as string, rowVersion: Number(data.row_version) };
}

export async function getDraft(tenantId: string, draftId: string): Promise<DraftRecord | null> {
  const admin = createAdminClient();
  const { data: draft } = await admin
    .from("order_drafts")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", draftId)
    .maybeSingle();
  if (!draft) return null;

  const row = draft as DraftRow;
  const { data: lines } = await admin
    .from("order_draft_lines")
    .select("*")
    .eq("draft_id", draftId)
    .order("seq", { ascending: true });

  const mapped = (lines ?? []).map((line) => toLine(line as LineRow));

  return {
    id: row.id,
    branchId: row.branch_id,
    businessDate: row.business_date,
    status: row.status,
    label: row.label,
    tableLabel: row.table_label,
    orderType: row.order_type,
    rowVersion: Number(row.row_version),
    updatedAt: row.updated_at,
    ownerName: null,
    deviceId: row.device_id,
    totalMinor: draftSubtotalMinor(mapped),
    lockedBy: row.device_id,
    lockExpiresAt: row.lock_expires_at,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    notes: row.notes,
    createdBy: row.created_by,
    convertedOrderId: row.converted_order_id,
    sentRounds: Number(row.sent_rounds ?? 0),
    isTraining: Boolean(row.is_training ?? false),
    lines: mapped,
  };
}

/**
 * Debounced save ka server hissa: version guard ke baad lines reconcile hoti hain.
 * Har change ka event append hota hai — is liye undo/redo aur audit dono chalte hain.
 */
export async function saveDraftLines(input: {
  tenantId: string;
  draftId: string;
  expectedVersion: number;
  lines: readonly DraftLine[];
  actor: string | null;
}): Promise<{ rowVersion: number; lines: DraftLine[] }> {
  const admin = createAdminClient();

  const current = await getDraft(input.tenantId, input.draftId);
  if (!current) throw new DraftRuleError("draft not found");
  if (current.rowVersion !== input.expectedVersion) throw new DraftConflictError(current.rowVersion);
  if (current.status !== "draft" && current.status !== "held") {
    throw new DraftRuleError("this draft is closed");
  }

  const { data: version, error: guardError } = await admin.rpc("draft_save_guard", {
    p_draft: input.draftId,
    p_expected_version: input.expectedVersion,
  });

  if (guardError) {
    if (guardError.code === "40001") throw new DraftConflictError(current.rowVersion + 1);
    throw new DraftRuleError(guardError.message);
  }

  const existing = new Map(current.lines.map((line) => [line.id, line]));
  const incomingIds = new Set(input.lines.map((line) => line.id));

  for (const [index, line] of input.lines.entries()) {
    const before = existing.get(line.id);
    if (!before) {
      const { error } = await admin.from("order_draft_lines").insert({
        id: line.id,
        draft_id: input.draftId,
        tenant_id: input.tenantId,
        seq: index + 1,
        item_id: line.itemId,
        name: line.name,
        unit_price_minor: line.unitPriceMinor,
        quantity_milli: line.quantityMilli,
        modifiers: line.modifiers,
        notes: line.notes ?? null,
        course: line.course ?? null,
        seat: line.seat ?? null,
        line_discount_minor: line.lineDiscountMinor,
      });
      if (error) throw new DraftRuleError(error.message);
      await logEvent({
        tenantId: input.tenantId,
        draftId: input.draftId,
        lineId: line.id,
        event: "line_added",
        payload: { itemId: line.itemId, quantityMilli: line.quantityMilli, unitPriceMinor: line.unitPriceMinor },
        actor: input.actor,
      });
      continue;
    }

    if (before.quantityMilli !== line.quantityMilli) {
      const { error } = await admin
        .from("order_draft_lines")
        .update({ quantity_milli: line.quantityMilli, seq: index + 1, updated_at: new Date().toISOString() })
        .eq("id", line.id)
        .eq("tenant_id", input.tenantId);
      if (error) throw new DraftRuleError(error.message);
      await logEvent({
        tenantId: input.tenantId,
        draftId: input.draftId,
        lineId: line.id,
        event: "line_qty_changed",
        payload: { from: before.quantityMilli, to: line.quantityMilli },
        actor: input.actor,
      });
    } else if (before.lineDiscountMinor !== line.lineDiscountMinor) {
      const { error } = await admin
        .from("order_draft_lines")
        .update({ line_discount_minor: line.lineDiscountMinor, updated_at: new Date().toISOString() })
        .eq("id", line.id)
        .eq("tenant_id", input.tenantId);
      if (error) throw new DraftRuleError(error.message);
      await logEvent({
        tenantId: input.tenantId,
        draftId: input.draftId,
        lineId: line.id,
        event: "line_discount_changed",
        payload: { from: before.lineDiscountMinor, to: line.lineDiscountMinor },
        actor: input.actor,
      });
    }
  }

  // Jo lines gayab hain: agar kabhi bheji nahi gayin to remove, warna void (reason ke baghair nahi).
  for (const [id, before] of existing) {
    if (incomingIds.has(id)) continue;
    if (before.status === "voided") continue;
    const { error } = await admin
      .from("order_draft_lines")
      .update({ status: "voided", void_reason: "removed before send", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("tenant_id", input.tenantId);
    if (error) throw new DraftRuleError(error.message);
    await logEvent({
      tenantId: input.tenantId,
      draftId: input.draftId,
      lineId: id,
      event: "line_removed",
      payload: { name: before.name },
      actor: input.actor,
    });
  }

  const fresh = await getDraft(input.tenantId, input.draftId);
  if (!fresh) throw new DraftRuleError("draft disappeared after save");
  return { rowVersion: Number(version ?? fresh.rowVersion), lines: fresh.lines };
}

export async function voidDraftLine(input: {
  tenantId: string;
  draftId: string;
  lineId: string;
  reason: string;
  managerPinRequired: boolean;
  managerPinProvided: boolean;
  actor: string | null;
}): Promise<{ rowVersion: number }> {
  validateVoid({
    reason: input.reason,
    managerPinRequired: input.managerPinRequired,
    managerPinProvided: input.managerPinProvided,
  });

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("draft_void_line", {
    p_draft: input.draftId,
    p_line: input.lineId,
    p_reason: input.reason.trim(),
    p_actor: input.actor,
    p_manager_pin: input.managerPinProvided,
  });

  if (error) throw new DraftRuleError(error.message);
  return { rowVersion: Number(data ?? 0) };
}

export async function setDraftStatus(input: {
  tenantId: string;
  draftId: string;
  status: "held" | "draft" | "abandoned";
  actor: string | null;
  label?: string | null;
}): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("order_drafts")
    .update({
      status: input.status,
      label: input.label ?? null,
      updated_at: new Date().toISOString(),
      ...(input.status === "abandoned" ? { archived_at: new Date().toISOString() } : {}),
    })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.draftId);
  if (error) throw new DraftRuleError(error.message);

  await logEvent({
    tenantId: input.tenantId,
    draftId: input.draftId,
    event: input.status === "held" ? "draft_held" : input.status === "abandoned" ? "draft_abandoned" : "draft_recalled",
    payload: { status: input.status },
    actor: input.actor,
  });
}

export async function markConverted(input: {
  tenantId: string;
  draftId: string;
  orderId: string;
  actor: string | null;
}): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("order_drafts")
    .update({
      status: "converted",
      converted_order_id: input.orderId,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.draftId);
  if (error) throw new DraftRuleError(error.message);

  await logEvent({
    tenantId: input.tenantId,
    draftId: input.draftId,
    event: "order_converted",
    payload: { orderId: input.orderId },
    actor: input.actor,
  });
}

export async function listDrafts(input: {
  tenantId: string;
  branchId: string;
  includeClosed?: boolean;
}): Promise<DraftSummary[]> {
  const admin = createAdminClient();
  const statuses = input.includeClosed ? ["draft", "held", "converted", "abandoned"] : ["draft", "held"];
  const { data } = await admin
    .from("order_drafts")
    .select("*")
    .eq("tenant_id", input.tenantId)
    .eq("branch_id", input.branchId)
    .in("status", statuses)
    .order("updated_at", { ascending: false })
    .limit(50);

  const rows = (data ?? []) as DraftRow[];
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const { data: lines } = await admin
    .from("order_draft_lines")
    .select("draft_id, item_id, name, unit_price_minor, quantity_milli, modifiers, line_discount_minor, status")
    .in("draft_id", ids)
    .eq("status", "active");

  const byDraft = new Map<string, DraftLine[]>();
  for (const raw of lines ?? []) {
    const row = raw as { draft_id: string } & LineRow;
    const list = byDraft.get(row.draft_id) ?? [];
    list.push(toLine(row));
    byDraft.set(row.draft_id, list);
  }

  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    label: row.label,
    tableLabel: row.table_label,
    orderType: row.order_type,
    rowVersion: Number(row.row_version),
    updatedAt: row.updated_at,
    ownerName: null,
    deviceId: row.device_id,
    totalMinor: draftSubtotalMinor(byDraft.get(row.id) ?? []),
    lockedBy: row.device_id,
    lockExpiresAt: row.lock_expires_at,
  }));
}

export async function archiveStaleDrafts(tenantId: string, hours: number): Promise<number> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("draft_archive_stale", { p_tenant: tenantId, p_hours: hours });
  if (error) throw new DraftRuleError(error.message);
  return Number(data ?? 0);
}

export function linesTotal(lines: readonly DraftLine[]): number {
  return draftSubtotalMinor(activeLines(lines));
}

/**
 * Phase 52 — round kitchen bhejna. Server line par sent_round/sent_at lagata hai aur
 * "sent_to_kitchen" event likhta hai; bheji hui line dobara nahi ja sakti.
 */
export async function sendRound(input: {
  tenantId: string;
  draftId: string;
  lineIds: readonly string[];
  actor: string | null;
}): Promise<{ round: number }> {
  const admin = createAdminClient();
  const draft = await getDraft(input.tenantId, input.draftId);
  if (!draft) throw new DraftRuleError("draft_not_found");

  const plan = planSendRound({
    lines: draft.lines,
    lineIds: input.lineIds,
    sentRounds: draft.sentRounds ?? 0,
  });

  const { data, error } = await admin.rpc("draft_send_round", {
    p_draft: input.draftId,
    p_line_ids: [...input.lineIds],
    p_actor: input.actor,
  });

  if (error) throw new DraftRuleError(error.message);
  return { round: Number(data ?? plan.round) };
}

/** Phase 52 — clear order: bina bheji lines hatt ti hain, bheji hui void ke liye rukti hain. */
export async function clearOrder(input: {
  tenantId: string;
  draftId: string;
  reason: string;
  actor: string | null;
}): Promise<{ removed: number; blocked: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("draft_clear_order", {
    p_draft: input.draftId,
    p_reason: input.reason,
    p_actor: input.actor,
  });

  if (error) throw new DraftRuleError(error.message);
  const payload = (data ?? {}) as { removed?: number; blocked?: number };
  return { removed: Number(payload.removed ?? 0), blocked: Number(payload.blocked ?? 0) };
}

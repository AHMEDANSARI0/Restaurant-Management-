"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import {
  addWaitlistEntry,
  createReservation,
  setReservationStatus,
  setWaitlistStatus,
} from "@/lib/tables/reservations-data";
import { isReservationStatus, isWaitlistStatus } from "@/lib/tables/reservations";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/reservations";

function minutesFrom(raw: FormDataEntryValue | null, fallback: number): number {
  const value = Number(String(raw ?? ""));
  return Number.isFinite(value) && value > 0 ? Math.min(480, Math.round(value)) : fallback;
}

export async function createReservationAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerName = String(formData.get("customerName") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  const time = String(formData.get("time") ?? "");
  const partySize = Math.min(99, Math.max(1, Number(formData.get("partySize") ?? 2) || 2));
  const tableId = String(formData.get("tableId") ?? "") || null;

  if (customerName.length < 2) redirect(`${BASE}?error=name`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) redirect(`${BASE}?error=time`);

  const reservedFor = new Date(`${date}T${time}:00+05:00`).toISOString();

  const result = await createReservation({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    customerName,
    customerPhone: String(formData.get("customerPhone") ?? "").trim() || null,
    partySize,
    reservedFor,
    durationMinutes: minutesFrom(formData.get("durationMinutes"), 90),
    tableId,
    source: "staff",
    note: String(formData.get("note") ?? "").trim() || null,
  });

  if (!result.ok) {
    logError("reservation.create_failed", { error: result.error });
    redirect(`${BASE}?error=${result.error}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "reservation.created",
    entityType: "reservation",
    entityId: result.id,
    after: { partySize, reservedFor, tableId },
  });

  revalidatePath(BASE);
}

export async function reservationStatusAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  const tableId = String(formData.get("tableId") ?? "") || null;

  if (!id || !isReservationStatus(status)) redirect(`${BASE}?error=status`);

  const result = await setReservationStatus({ tenantId: scope.tenantId, id, status, tableId });
  if (!result.ok) {
    logError("reservation.status_failed", { error: result.error });
    redirect(`${BASE}?error=${result.error ?? "status"}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "reservation.status",
    entityType: "reservation",
    entityId: id,
    after: { status, tableId },
  });

  revalidatePath(BASE);
}

export async function addWaitlistAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const customerName = String(formData.get("customerName") ?? "").trim();
  if (customerName.length < 1) redirect(`${BASE}?error=name`);

  const result = await addWaitlistEntry({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    customerName,
    customerPhone: String(formData.get("customerPhone") ?? "").trim() || null,
    partySize: Math.min(99, Math.max(1, Number(formData.get("partySize") ?? 2) || 2)),
    quotedMinutes: minutesFrom(formData.get("quotedMinutes"), 15),
    note: String(formData.get("note") ?? "").trim() || null,
  });

  if (!result.ok) redirect(`${BASE}?error=waitlist`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "waitlist.added",
    entityType: "waitlist",
    entityId: null,
    after: { customerName },
  });

  revalidatePath(BASE);
}

export async function waitlistStatusAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!id || !isWaitlistStatus(status)) redirect(`${BASE}?error=status`);

  await setWaitlistStatus({ tenantId: scope.tenantId, id, status });

  await writeAudit({
    tenantId: scope.tenantId,
    action: "waitlist.status",
    entityType: "waitlist",
    entityId: id,
    after: { status },
  });

  revalidatePath(BASE);
}

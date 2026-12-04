"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope } from "@/lib/reports/access";
import { confirmClaim, decideClaim, reconcileClaim } from "@/lib/claims/data";
import { validateRejectReason } from "@/lib/claims/claims";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/payment-claims";

function back(params: Record<string, string>): string {
  return `${BASE}?${new URLSearchParams(params).toString()}`;
}

export async function confirmClaimAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!actor?.profileId || !scope) redirect(`/login?next=${BASE}`);

  const claimId = String(formData.get("claimId") ?? "").trim();
  if (!claimId) redirect(back({ error: "missing" }));

  const result = await confirmClaim({
    tenantId: scope.tenantId,
    claimId,
    confirmedBy: actor.profileId as string,
  });

  if (!result.ok) {
    logError("admin.claim_confirm_failed", { error: result.error });
    redirect(back({ error: result.error }));
  }

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor.profileId,
    action: "claim.confirmed",
    entityType: "payment_claim",
    entityId: claimId,
    after: { role: actor.role, paymentId: result.paymentId, dueMinor: result.dueMinor },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "confirmed" }));
}

export async function rejectClaimAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!actor?.profileId || !scope) redirect(`/login?next=${BASE}`);

  const claimId = String(formData.get("claimId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);

  if (!claimId) redirect(back({ error: "missing" }));
  if (validateRejectReason(reason)) redirect(back({ error: "reason" }));

  const result = await decideClaim({
    tenantId: scope.tenantId,
    claimId,
    decidedBy: actor.profileId,
    status: "rejected",
    reason,
  });

  if (!result.ok) redirect(back({ error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor.profileId,
    action: "claim.rejected",
    entityType: "payment_claim",
    entityId: claimId,
    after: { reason },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "rejected" }));
}

export async function reconcileClaimAction(formData: FormData): Promise<void> {
  const actor = await getActor();
  const scope = await resolveAdminScope();
  if (!actor?.profileId || !scope) redirect(`/login?next=${BASE}`);

  const claimId = String(formData.get("claimId") ?? "").trim();
  if (!claimId) redirect(back({ error: "missing" }));

  const result = await reconcileClaim({
    tenantId: scope.tenantId,
    claimId,
    reconciledBy: actor.profileId,
  });

  if (!result.ok) redirect(back({ error: result.error }));

  await writeAudit({
    tenantId: scope.tenantId,
    actorId: actor.profileId,
    action: "claim.reconciled",
    entityType: "payment_claim",
    entityId: claimId,
    after: { role: actor.role },
  });

  revalidatePath(BASE);
  redirect(back({ ok: "reconciled" }));
}

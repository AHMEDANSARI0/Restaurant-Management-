import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getActor } from "@/lib/auth/actor";
import { confirmClaim, decideClaim, loadClaimQueue } from "@/lib/claims/data";
import { canRoleConfirm, validateRejectReason } from "@/lib/claims/claims";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { originGuard } from "@/lib/http/origin";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const actor = await getActor();
  if (!actor?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const tableId = request.nextUrl.searchParams.get("tableId");
  const scope = request.nextUrl.searchParams.get("scope") ?? "table";

  const claims = await loadClaimQueue({
    tenantId: actor.tenantId,
    branchId: actor.branchId,
    tableId: tableId && /^[0-9a-f-]{36}$/i.test(tableId) ? tableId : null,
    all: scope === "branch",
    limit: scope === "branch" ? 100 : 20,
  });

  return NextResponse.json(
    {
      claims,
      role: actor.role,
    },
    { headers: { "cache-control": "no-store" } },
  );
}

const bodySchema = z.object({
  action: z.enum(["confirm", "reject"]),
  claimId: z.string().uuid(),
  reason: z.string().max(200).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const actor = await getActor();
  if (!actor?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!actor.profileId) return NextResponse.json({ error: "no_profile" }, { status: 403 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const input = parsed.data;

  if (input.action === "confirm") {
    const result = await confirmClaim({
      tenantId: actor.tenantId,
      claimId: input.claimId,
      confirmedBy: actor.profileId,
    });

    if (!result.ok) {
      const status = result.error === "not_found" ? 404 : result.error === "needs_manager" ? 403 : 409;
      return NextResponse.json({ error: result.error }, { status });
    }

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.profileId,
      action: "claim.confirmed",
      entityType: "payment_claim",
      entityId: input.claimId,
      after: { role: actor.role, paymentId: result.paymentId, dueMinor: result.dueMinor },
    });

    return NextResponse.json({ status: result.status, paymentId: result.paymentId, dueMinor: result.dueMinor });
  }

  const reason = (input.reason ?? "").trim();
  if (validateRejectReason(reason)) {
    return NextResponse.json({ error: "reason_too_short" }, { status: 400 });
  }

  // threshold waali bari dawa sirf manager/cashier reject kare (waiter ke haath mein na ho)
  const claims = await loadClaimQueue({ tenantId: actor.tenantId, branchId: actor.branchId, limit: 200, all: true });
  const claim = claims.find((row) => row.id === input.claimId);

  if (!claim) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!canRoleConfirm(actor.role, claim.amountMinor, claim.thresholdMinor) && actor.role === "waiter") {
    return NextResponse.json({ error: "needs_manager" }, { status: 403 });
  }

  const result = await decideClaim({
    tenantId: actor.tenantId,
    claimId: input.claimId,
    decidedBy: actor.profileId,
    status: "rejected",
    reason,
  });

  if (!result.ok) {
    logError("pos.claim_reject_failed", { error: result.error });
    return NextResponse.json({ error: result.error }, { status: 409 });
  }

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.profileId,
    action: "claim.rejected",
    entityType: "payment_claim",
    entityId: input.claimId,
    after: { reason, role: actor.role },
  });

  return NextResponse.json({ ok: true });
}

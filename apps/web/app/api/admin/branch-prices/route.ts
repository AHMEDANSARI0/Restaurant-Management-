import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { canDo } from "@/lib/auth/permission-service";
import { planOverrideWrites } from "@/lib/menu/branch-price";
import { writeAudit } from "@/lib/audit";
import { ipFromHeaders } from "@/lib/security/events";

/**
 * Phase 58 — branch price overrides (admin).
 *
 * Server par har qeemat dobara check hoti hai: base price DB se aati hai, browser
 * se nahi — warna koi devtools se 0 likh kar munafa kha sakta. Jo row khali chhori
 * jaye wo base par wapas (`planOverrideWrites`).
 */

const bodySchema = z.object({
  branchId: z.string().uuid(),
  changes: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        branchPriceMinor: z.number().int().min(0).max(100_000_000).nullable(),
      }),
    )
    .max(500),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const pinSession = token ? await verifyPinSession(token) : null;
  const actor = await getActor();
  const scope = await resolveAdminScope();

  const tenantId = pinSession?.tenantId ?? actor?.tenantId ?? scope?.tenantId ?? null;
  const role = pinSession?.role ?? actor?.role ?? "";

  if (!tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Qeemat badalna = price change permission.
  if (!(await canDo(tenantId, role, "order.price_change"))) {
    return NextResponse.json(
      { error: "forbidden", message: tr("Only an owner or manager can change branch prices.") },
      { status: 403 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Branch isi tenant ki ho — warna kisi aur branch ki qeemat badal denge.
  const { data: branch } = await admin
    .from("branches")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("id", parsed.data.branchId)
    .maybeSingle();

  if (!branch) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const itemIds = parsed.data.changes.map((change) => change.itemId);
  if (itemIds.length === 0) return NextResponse.json({ ok: true, upserts: 0, deletes: 0 });

  const { data: items } = await admin
    .from("menu_items")
    .select("id, base_price_minor")
    .eq("tenant_id", tenantId)
    .in("id", itemIds);

  const baseById = new Map((items ?? []).map((item) => [item.id as string, Number(item.base_price_minor)]));

  const plan = planOverrideWrites(
    parsed.data.changes
      .filter((change) => baseById.has(change.itemId))
      .map((change) => ({
        itemId: change.itemId,
        basePriceMinor: baseById.get(change.itemId) ?? 0,
        branchPriceMinor: change.branchPriceMinor,
      })),
  );

  if (plan.errors.length > 0) {
    return NextResponse.json(
      { error: "invalid_price", detail: plan.errors, message: tr("A price cannot be negative.") },
      { status: 400 },
    );
  }

  if (plan.deletes.length > 0) {
    const { error } = await admin
      .from("branch_item_prices")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("branch_id", parsed.data.branchId)
      .in("item_id", plan.deletes);

    if (error) {
      return NextResponse.json({ error: "save_failed", message: tr("Could not save.") }, { status: 500 });
    }
  }

  if (plan.upserts.length > 0) {
    const { error } = await admin.from("branch_item_prices").upsert(
      plan.upserts.map((row) => ({
        tenant_id: tenantId,
        branch_id: parsed.data.branchId,
        item_id: row.itemId,
        price_minor: row.priceMinor,
        updated_by: actor?.profileId ?? pinSession?.profileId ?? null,
      })),
      { onConflict: "tenant_id,branch_id,item_id" },
    );

    if (error) {
      return NextResponse.json({ error: "save_failed", message: tr("Could not save.") }, { status: 500 });
    }
  }

  await writeAudit({
    tenantId,
    actorId: actor?.profileId ?? pinSession?.profileId ?? null,
    action: "menu.item_updated",
    entityType: "branch_prices",
    entityId: parsed.data.branchId,
    after: { upserts: plan.upserts.length, deletes: plan.deletes.length },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({ ok: true, upserts: plan.upserts.length, deletes: plan.deletes.length });
}

import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { canDo } from "@/lib/auth/permission-service";
import { requireModule } from "@/lib/modules/guard";
import { deleteDeal, toggleDeal, upsertDeal } from "@/lib/deals/data";
import { writeAudit } from "@/lib/audit";
import { ipFromHeaders } from "@/lib/security/events";

/**
 * Phase 58 — deals ki likhai (admin).
 *
 * Kaun: `menu.edit` (owner/manager). Kaun sa module: `deals` — plan mein na ho to
 * 402. Har save audit mein jata hai (qeemat band karna = paisa band karna).
 */

const saveSchema = z.object({
  action: z.literal("save"),
  id: z.string().uuid().nullish(),
  name: z.string().min(2).max(60),
  kind: z.enum(["combo", "happy_hour"]),
  priceMinor: z.number().int().min(0).max(10_000_000).nullish(),
  percentBps: z.number().int().min(1).max(10000).nullish(),
  weekday: z.number().int().min(0).max(6).nullish(),
  startsMinute: z.number().int().min(0).max(1440).nullish(),
  endsMinute: z.number().int().min(0).max(1440).nullish(),
  isActive: z.boolean(),
  items: z
    .array(z.object({ itemId: z.string().uuid(), qty: z.number().int().min(1).max(99) }))
    .max(20),
});

const toggleSchema = z.object({
  action: z.literal("toggle"),
  id: z.string().uuid(),
  isActive: z.boolean(),
});

const deleteSchema = z.object({ action: z.literal("delete"), id: z.string().uuid() });

const bodySchema = z.discriminatedUnion("action", [saveSchema, toggleSchema, deleteSchema]);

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

  const blocked = await requireModule(tenantId, "deals");
  if (blocked) return blocked;

  if (!(await canDo(tenantId, role, "menu.edit"))) {
    return NextResponse.json(
      { error: "forbidden", message: tr("Only an owner or manager can change deals.") },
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

  if (parsed.data.action === "toggle") {
    const ok = await toggleDeal(tenantId, parsed.data.id, parsed.data.isActive);
    return NextResponse.json({ ok }, { status: ok ? 200 : 500 });
  }

  if (parsed.data.action === "delete") {
    const ok = await deleteDeal(tenantId, parsed.data.id);
    return NextResponse.json({ ok }, { status: ok ? 200 : 500 });
  }

  const input = parsed.data;

  if (input.kind === "combo" && (!input.priceMinor || input.priceMinor <= 0)) {
    return NextResponse.json(
      { error: "deal_price_required", message: tr("A combo needs a bundle price.") },
      { status: 400 },
    );
  }

  if (input.kind === "combo" && input.items.length < 2) {
    return NextResponse.json(
      { error: "deal_items_required", message: tr("A combo needs at least two items.") },
      { status: 400 },
    );
  }

  if (
    input.kind === "happy_hour" &&
    (!input.percentBps || input.weekday === null || input.weekday === undefined ||
      input.startsMinute === null || input.startsMinute === undefined ||
      input.endsMinute === null || input.endsMinute === undefined)
  ) {
    return NextResponse.json(
      { error: "happy_hour_fields", message: tr("A happy hour needs a percent, a day and a time window.") },
      { status: 400 },
    );
  }

  const result = await upsertDeal({
    tenantId,
    id: input.id ?? null,
    name: input.name,
    kind: input.kind,
    priceMinor: input.priceMinor ?? null,
    percentBps: input.percentBps ?? null,
    weekday: input.weekday ?? null,
    startsMinute: input.startsMinute ?? null,
    endsMinute: input.endsMinute ?? null,
    isActive: input.isActive,
    items: input.items,
  });

  if (result.error) {
    return NextResponse.json(
      { error: "save_failed", message: tr("The deal could not be saved.") },
      { status: 500 },
    );
  }

  await writeAudit({
    tenantId,
    actorId: actor?.profileId ?? pinSession?.profileId ?? null,
    action: "discount.created",
    entityType: "deal",
    entityId: result.id,
    after: input,
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({ ok: true, id: result.id });
}

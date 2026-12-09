import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { DraftRuleError } from "@/lib/pos/draft-state";
import { clearOrder, markConverted, sendRound, setDraftStatus, voidDraftLine } from "@/lib/pos/drafts";
import { originGuard } from "@/lib/http/origin";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const bodySchema = z.union([
  z.object({
    action: z.literal("void-line"),
    lineId: z.string().uuid(),
    reason: z.string().max(200),
    managerPinRequired: z.boolean().default(false),
    managerPinProvided: z.boolean().default(false),
  }),
  z.object({ action: z.literal("hold"), label: z.string().max(80).nullish() }),
  z.object({ action: z.literal("recall") }),
  z.object({ action: z.literal("convert"), orderId: z.string().uuid() }),
  z.object({
    action: z.literal("send-round"),
    lineIds: z.array(z.string().uuid()).min(1).max(200),
  }),
  z.object({ action: z.literal("clear"), reason: z.string().min(3).max(200) }),
]);

async function currentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? await verifyPinSession(token) : null;
}

type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const session = await currentSession();
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  try {
    if (parsed.data.action === "void-line") {
      const result = await voidDraftLine({
        tenantId: session.tenantId,
        draftId: id,
        lineId: parsed.data.lineId,
        reason: parsed.data.reason,
        managerPinRequired: parsed.data.managerPinRequired,
        managerPinProvided: parsed.data.managerPinProvided,
        actor: session.profileId,
      });

      await writeAudit({
        tenantId: session.tenantId,
        actorId: session.profileId,
        action: "pos.draft.line_voided",
        entityType: "order_draft",
        entityId: id,
        after: {
          lineId: parsed.data.lineId,
          reason: parsed.data.reason,
          managerPin: parsed.data.managerPinProvided,
        },
      });

      return NextResponse.json(result);
    }

    if (parsed.data.action === "hold") {
      await setDraftStatus({
        tenantId: session.tenantId,
        draftId: id,
        status: "held",
        label: parsed.data.label ?? null,
        actor: session.profileId,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === "recall") {
      await setDraftStatus({
        tenantId: session.tenantId,
        draftId: id,
        status: "draft",
        actor: session.profileId,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === "send-round") {
      const result = await sendRound({
        tenantId: session.tenantId,
        draftId: id,
        lineIds: parsed.data.lineIds,
        actor: session.profileId,
      });

      await writeAudit({
        tenantId: session.tenantId,
        actorId: session.profileId,
        action: "pos.draft.round_sent",
        entityType: "order_draft",
        entityId: id,
        after: { round: result.round, lines: parsed.data.lineIds.length },
      });

      return NextResponse.json(result);
    }

    if (parsed.data.action === "clear") {
      const result = await clearOrder({
        tenantId: session.tenantId,
        draftId: id,
        reason: parsed.data.reason,
        actor: session.profileId,
      });

      await writeAudit({
        tenantId: session.tenantId,
        actorId: session.profileId,
        action: "pos.draft.order_cleared",
        entityType: "order_draft",
        entityId: id,
        after: { reason: parsed.data.reason, ...result },
      });

      return NextResponse.json(result);
    }

    await markConverted({
      tenantId: session.tenantId,
      draftId: id,
      orderId: parsed.data.orderId,
      actor: session.profileId,
    });
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof DraftRuleError) {
      return NextResponse.json({ error: "rule_violation", message: cause.message }, { status: 400 });
    }
    logError("pos.drafts.action_failed", { error: String(cause) });
    return NextResponse.json({ error: "action_failed" }, { status: 500 });
  }
}

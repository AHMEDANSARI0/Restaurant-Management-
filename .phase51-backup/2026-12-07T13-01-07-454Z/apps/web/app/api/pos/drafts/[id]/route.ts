import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { DraftConflictError, getDraft, saveDraftLines, setDraftStatus } from "@/lib/pos/drafts";
import { DraftRuleError } from "@/lib/pos/draft-state";
import { originGuard } from "@/lib/http/origin";
import { error as logError } from "@/lib/logger";

const lineSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid().nullable(),
  name: z.string().min(1).max(200),
  unitPriceMinor: z.number().int().min(0),
  quantityMilli: z.number().int().min(0).max(100_000_000),
  modifiers: z
    .array(
      z.object({
        optionId: z.string(),
        name: z.string(),
        priceDeltaMinor: z.number().int(),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .default([]),
  notes: z.string().max(300).nullish(),
  course: z.number().int().min(1).max(9).nullish(),
  seat: z.number().int().min(1).max(99).nullish(),
  lineDiscountMinor: z.number().int().min(0).default(0),
  status: z.enum(["active", "voided"]).default("active"),
});

const patchSchema = z.object({
  expectedVersion: z.number().int().min(1),
  lines: z.array(lineSchema).max(200),
});

const statusSchema = z.object({
  status: z.enum(["held", "draft", "abandoned"]),
  label: z.string().max(80).nullish(),
});

async function currentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? await verifyPinSession(token) : null;
}

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: Context): Promise<NextResponse> {
  const session = await currentSession();
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const draft = await getDraft(session.tenantId, id);
  if (!draft) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ draft });
}

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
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

  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  try {
    const saved = await saveDraftLines({
      tenantId: session.tenantId,
      draftId: id,
      expectedVersion: parsed.data.expectedVersion,
      lines: parsed.data.lines.map((line) => ({
        id: line.id,
        itemId: line.itemId,
        name: line.name,
        unitPriceMinor: line.unitPriceMinor,
        quantityMilli: line.quantityMilli,
        modifiers: line.modifiers,
        notes: line.notes ?? null,
        course: line.course ?? null,
        seat: line.seat ?? null,
        lineDiscountMinor: line.lineDiscountMinor,
        status: line.status,
      })),
      actor: session.profileId,
    });
    return NextResponse.json(saved);
  } catch (cause) {
    if (cause instanceof DraftConflictError) {
      return NextResponse.json(
        { error: "version_conflict", serverVersion: cause.serverVersion },
        { status: 409 },
      );
    }
    if (cause instanceof DraftRuleError) {
      return NextResponse.json({ error: "rule_violation", message: cause.message }, { status: 400 });
    }
    logError("pos.drafts.patch_failed", { error: String(cause) });
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
}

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

  const parsed = statusSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  try {
    await setDraftStatus({
      tenantId: session.tenantId,
      draftId: id,
      status: parsed.data.status,
      label: parsed.data.label ?? null,
      actor: session.profileId,
    });
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof DraftRuleError) {
      return NextResponse.json({ error: "rule_violation", message: cause.message }, { status: 400 });
    }
    return NextResponse.json({ error: "update_failed" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const session = await currentSession();
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await setDraftStatus({
      tenantId: session.tenantId,
      draftId: id,
      status: "abandoned",
      actor: session.profileId,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }
}

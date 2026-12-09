import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosSettings, businessDateFor } from "@/lib/pos/settings";
import { createDraft, listDrafts } from "@/lib/pos/drafts";
import { originGuard } from "@/lib/http/origin";
import { error as logError } from "@/lib/logger";

const createSchema = z.object({
  deviceId: z.string().min(1).max(80),
  orderType: z.enum(["dine_in", "takeaway", "delivery", "pickup"]).default("dine_in"),
  tableId: z.string().uuid().nullish(),
  tableLabel: z.string().max(80).nullish(),
  label: z.string().max(80).nullish(),
  isTraining: z.boolean().optional(),
});

async function currentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? await verifyPinSession(token) : null;
}

export async function GET(): Promise<NextResponse> {
  const session = await currentSession();
  if (!session?.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const drafts = await listDrafts({ tenantId: session.tenantId, branchId: session.branchId });
    return NextResponse.json({ drafts });
  } catch (cause) {
    logError("pos.drafts.list_failed", { error: String(cause) });
    return NextResponse.json({ error: "list_failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const session = await currentSession();
  if (!session?.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  try {
    const settings = await loadPosSettings(session.tenantId, session.branchId);
    const draft = await createDraft({
      tenantId: session.tenantId,
      branchId: session.branchId,
      businessDate: businessDateFor(new Date(), settings.timezone, settings.businessDayCutoff),
      profileId: session.profileId,
      deviceId: parsed.data.deviceId,
      orderType: parsed.data.orderType,
      tableId: parsed.data.tableId ?? null,
      tableLabel: parsed.data.tableLabel ?? null,
      label: parsed.data.label ?? null,
      isTraining: parsed.data.isTraining ?? false,
    });
    return NextResponse.json(draft, { status: 201 });
  } catch (cause) {
    logError("pos.drafts.create_failed", { error: String(cause) });
    return NextResponse.json({ error: "create_failed" }, { status: 500 });
  }
}

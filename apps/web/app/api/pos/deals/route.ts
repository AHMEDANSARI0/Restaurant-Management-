import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { requireModule } from "@/lib/modules/guard";
import { loadPosDeals } from "@/lib/deals/data";
import { bestDeal, evaluateDeal, type CartLine } from "@/lib/deals/pricing";
import { loadPosSettings } from "@/lib/pos/settings";

/**
 * Phase 58 — POS ke deals.
 *
 *   GET  → is waqt ke active deals (combo + happy hour)
 *   POST → cart ke against discount ka hisaab (server par, browser ke number par nahi)
 *
 * Ye route paisa **nahi** likhta: sirf `discountMinor` deta hai. Order POST par
 * wohi hisaab dobara hota hai — is liye screen ka number badal dene se bill nahi
 * badalta.
 */

const previewSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        qty: z.number().int().min(1).max(999),
        unitPriceMinor: z.number().int().min(0).max(100_000_000),
      }),
    )
    .min(1)
    .max(200),
  dealId: z.string().uuid().optional(),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const blocked = await requireModule(session.tenantId, "deals");
  if (blocked) return blocked;

  const deals = await loadPosDeals(session.tenantId);

  return NextResponse.json({
    deals: deals.map((deal) => ({
      id: deal.id,
      name: deal.name,
      kind: deal.kind,
      priceMinor: deal.priceMinor,
      percentBps: deal.percentBps,
      weekday: deal.weekday,
      startsMinute: deal.startsMinute,
      endsMinute: deal.endsMinute,
      items: deal.items,
    })),
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const blocked = await requireModule(session.tenantId, "deals");
  if (blocked) return blocked;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = previewSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation_failed", message: tr("The cart could not be read.") },
      { status: 400 },
    );
  }

  const settings = await loadPosSettings(session.tenantId, session.branchId ?? "");
  const deals = await loadPosDeals(session.tenantId);
  const lines: CartLine[] = parsed.data.lines;

  if (parsed.data.dealId) {
    const deal = deals.find((row) => row.id === parsed.data.dealId);
    if (!deal) return NextResponse.json({ error: "not_found" }, { status: 404 });

    const result = evaluateDeal({
      deal,
      lines,
      now: new Date(),
      timeZone: settings.timezone,
    });

    return NextResponse.json({ result });
  }

  const best = bestDeal({ deals, lines, now: new Date(), timeZone: settings.timezone });
  return NextResponse.json({ best, dealCount: deals.length });
}

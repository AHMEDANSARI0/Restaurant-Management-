import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { ensureChartOfAccounts, postEntry } from "@/lib/ledger/data";
import { LedgerRuleError } from "@/lib/ledger/post";
import { error as logError } from "@/lib/logger";

const lineSchema = z.object({
  code: z.string().regex(/^[1-5]\d{3}$/),
  debitMinor: z.number().int().min(0).optional(),
  creditMinor: z.number().int().min(0).optional(),
  memo: z.string().max(200).optional(),
});

const bodySchema = z.object({
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.enum([
    "sale",
    "payment",
    "refund",
    "credit_note",
    "expense",
    "paid_in",
    "paid_out",
    "rounding",
    "tip",
    "day_close",
    "opening",
    "correction",
  ]),
  sourceId: z.string().max(120).nullish(),
  memo: z.string().max(200).optional(),
  lines: z.array(lineSchema).min(2).max(60),
});

/**
 * Phase 54 — journal posting endpoint.
 * Server khud balance check karta hai (aur DB bhi, deferred constraint se).
 * Wahi `sourceId` dobara aaye to purani entry wapas — double posting nahi.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = originGuard(request);
  if (guard) return guard;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  try {
    await ensureChartOfAccounts(session.tenantId);
    const result = await postEntry({
      tenantId: session.tenantId,
      branchId: session.branchId ?? null,
      actor: session.profileId ?? null,
      entry: {
        entryDate: parsed.data.entryDate,
        source: parsed.data.source,
        sourceId: parsed.data.sourceId ?? null,
        memo: parsed.data.memo,
        lines: parsed.data.lines,
      },
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (cause) {
    if (cause instanceof LedgerRuleError) {
      return NextResponse.json({ error: "rule_violation", message: cause.message }, { status: 400 });
    }
    logError("ledger.post_failed", { error: String(cause) });
    return NextResponse.json({ error: "post_failed" }, { status: 500 });
  }
}

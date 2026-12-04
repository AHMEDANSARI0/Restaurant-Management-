import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createClaim, loadPublicBill } from "@/lib/claims/data";
import { cleanReference, validateClaimInput } from "@/lib/claims/claims";
import { rateLimit } from "@/lib/ratelimit";
import { info } from "@/lib/logger";

const claimSchema = z.object({
  orderToken: z.string().uuid(),
  methodCode: z.enum(["wallet_transfer", "card", "cod"]),
  reference: z.string().min(4).max(64),
});

function clientFingerprint(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const bill = await loadPublicBill(token);
  if (!bill) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({ bill }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = claimSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const input = parsed.data;
  const problem = validateClaimInput(input);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  // Aik phone se bar bar claim na ho — 6 dafa / 10 minute
  const limit = await rateLimit(`claim:${clientFingerprint(request)}`, 6, 600);
  if (!limit.allowed) {
    return NextResponse.json({ error: "too_many_claims" }, { status: 429 });
  }

  const result = await createClaim({
    orderToken: input.orderToken,
    methodCode: input.methodCode,
    reference: cleanReference(input.reference),
  });

  if (!result.ok) {
    const status = result.error === "not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error }, { status });
  }

  info("public.claim_created", { amountMinor: result.amountMinor });

  return NextResponse.json({ ok: true, status: result.status, claimId: result.claimId });
}

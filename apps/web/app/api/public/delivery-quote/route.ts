import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { loadPublicBranch } from "@/lib/public/menu";
import { quoteDeliveryZone } from "@/lib/delivery/zones-data";
import { rateLimit } from "@/lib/ratelimit";

const bodySchema = z.object({
  publicToken: z.string().uuid(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  subtotalMinor: z.number().int().min(0).max(100_000_000).optional(),
});

function clientFingerprint(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const input = parsed.data;
  const branch = await loadPublicBranch(input.publicToken);
  if (!branch) return NextResponse.json({ error: "invalid_link" }, { status: 404 });

  const limited = await rateLimit(`delivery-quote:${branch.tenantId}:${clientFingerprint(request)}`, 40, 300);
  if (!limited.allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const quote = await quoteDeliveryZone({
    tenantId: branch.tenantId,
    branchId: branch.branchId,
    lat: input.lat,
    lng: input.lng,
    subtotalMinor: input.subtotalMinor ?? 0,
  });

  if (!quote) return NextResponse.json({ error: "quote_failed" }, { status: 500 });

  return NextResponse.json(
    {
      inZone: quote.inZone,
      zoneName: quote.zoneName,
      feeMinor: quote.feeMinor,
      minOrderMinor: quote.minOrderMinor,
      meetsMinimum: quote.meetsMinimum,
      etaMinutes: quote.etaMinutes,
      distanceM: quote.distanceM,
    },
    { headers: { "cache-control": "no-store" } },
  );
}

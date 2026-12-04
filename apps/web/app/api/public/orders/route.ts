import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { loadPublicBranch } from "@/lib/public/menu";
import { placePublicOrder } from "@/lib/public/place-order";
import { rateLimit } from "@/lib/ratelimit";
import { verifyOrderOtp } from "@/lib/website/ordering";
import { info } from "@/lib/logger";
import { GUEST_COOKIE } from "@/lib/tables/guest-cookie";

const bodySchema = z.object({
  publicToken: z.string().uuid(),
  clientOrderId: z.string().uuid(),
  orderType: z.enum(["dine_in", "takeaway", "pickup", "delivery"]),
  tableLabel: z.string().max(40).optional(),
  tableToken: z.string().min(8).max(40).optional(),
  customerName: z.string().min(2).max(80),
  customerPhone: z.string().min(7).max(20),
  notes: z.string().max(200).optional(),
  requestedFor: z.string().datetime().optional(),
  otpChallengeId: z.string().uuid().optional(),
  otpCode: z.string().min(4).max(8).optional(),
  delivery: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      address: z.string().min(10).max(200),
      landmark: z.string().max(120).optional(),
    })
    .optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantityMilli: z.number().int().min(250).max(50_000),
      }),
    )
    .min(1)
    .max(40),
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
  if (!branch.onlineOrderingEnabled) {
    return NextResponse.json({ error: "ordering_disabled" }, { status: 403 });
  }

  // Risk-based OTP: sirf tab jab client ke paas challenge ho (bara total / bohat attempts)
  if (input.otpChallengeId) {
    if (!input.otpCode) return NextResponse.json({ error: "otp_required" }, { status: 401 });

    const verified = await verifyOrderOtp({
      tenantId: branch.tenantId,
      challengeId: input.otpChallengeId,
      code: input.otpCode,
    });

    if (!verified.ok) return NextResponse.json({ error: "otp_invalid" }, { status: 401 });
  }

  const fingerprint = clientFingerprint(request);
  const limited = await rateLimit(`qr-order:${branch.tenantId}:${fingerprint}`, 8, 600);
  if (!limited.allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const result = await placePublicOrder({
    branch,
    publicToken: input.publicToken,
    clientOrderId: input.clientOrderId,
    orderType: input.orderType,
    tableToken: input.tableToken ?? null,
    tableLabel: input.tableLabel ?? null,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    notes: input.notes ?? null,
    lines: input.lines.map((line) => ({ itemId: line.itemId, quantityMilli: line.quantityMilli })),
    delivery: input.delivery ?? null,
    requestedFor: input.requestedFor ?? null,
    guestSessionToken: (await cookies()).get(GUEST_COOKIE)?.value ?? null,
    ipHash: fingerprint,
  });

  if (!result.ok) {
    const status =
      result.error === "session_required"
        ? 409
        : ["unknown_items", "outside_zone", "below_minimum", "address_required", "location_required", "fee_mismatch"].includes(
              result.error,
            )
          ? 400
          : 500;
    return NextResponse.json({ error: result.error }, { status });
  }

  info("public.order.created", {
    orderNumber: result.orderNumber,
    branchId: branch.branchId,
    totalMinor: result.totalMinor,
  });

  return NextResponse.json({
    orderNumber: result.orderNumber,
    orderToken: result.orderToken,
    totalMinor: result.totalMinor,
    statusUrl: `/m/${input.publicToken}/order/${result.orderToken}`,
  });
}

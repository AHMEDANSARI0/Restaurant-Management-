import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueNotification } from "@/lib/notifications/queue";
import { rateLimit } from "@/lib/ratelimit";
import { getEnv } from "@/lib/env";
import { info, error as logError } from "@/lib/logger";
import { helpMessage, normalizePhone, notFoundMessage, orderMessage } from "@/lib/whatsapp/messages";

/**
 * Phase 37 — WhatsApp order bot (Cloud API webhook).
 *
 *   GET  /api/whatsapp/webhook   → Meta ka verification (hub.challenge)
 *   POST /api/whatsapp/webhook   → aane wala message
 *
 * Bot sirf do sawal samajhta hai (aur kuch nahi — chhota rakha hai):
 *   "status"  → us number ka aakhri order + halat
 *   "menu"    → public menu ka link
 *
 * Jawab outbox mein jata hai (`enqueueNotification`) — is liye WhatsApp band ho
 * ya Meta fail kare, jawab zaya nahi hota; `npm run notifications:dispatch`
 * (ya cron) bhej deta hai.
 */

export const dynamic = "force-dynamic";

type CloudMessage = {
  from?: string;
  type?: string;
  text?: { body?: string };
};

type CloudPayload = {
  entry?: {
    changes?: {
      value?: {
        messages?: CloudMessage[];
        contacts?: { profile?: { name?: string }; wa_id?: string }[];
      };
    }[];
  }[];
};

function verifyToken(): string {
  return process.env.WHATSAPP_VERIFY_TOKEN ?? "";
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge") ?? "";

  if (mode !== "subscribe") return NextResponse.json({ error: "bad_mode" }, { status: 400 });
  if (!verifyToken()) {
    return NextResponse.json({ error: "verify_token_missing" }, { status: 500 });
  }
  if (token !== verifyToken()) return NextResponse.json({ error: "bad_token" }, { status: 403 });

  // Meta ko seedha challenge chahiye (JSON nahi)
  return new NextResponse(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let payload: CloudPayload;
  try {
    payload = (await request.json()) as CloudPayload;
  } catch {
    // Meta ko hamesha 200 — warna wo dobara bhejta rehta hai
    return NextResponse.json({ ok: true, skipped: "invalid_json" });
  }

  const messages = (payload.entry ?? []).flatMap((entry) =>
    (entry.changes ?? []).flatMap((change) => change.value?.messages ?? []),
  );

  if (messages.length === 0) return NextResponse.json({ ok: true, skipped: "no_messages" });

  const env = getEnv();
  const slug = process.env.WHATSAPP_TENANT_SLUG ?? process.env.DEV_TENANT_SLUG ?? "demo";
  const admin = createAdminClient();

  const { data: tenant } = await admin.from("tenants").select("id, name").eq("slug", slug).maybeSingle();
  if (!tenant) {
    logError("whatsapp.tenant_missing", { slug });
    return NextResponse.json({ ok: true, skipped: "tenant_missing" });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "http://localhost:3000";

  for (const message of messages) {
    const phone = message.from ? normalizePhone(message.from) : null;
    const text = String(message.text?.body ?? "").trim().toLowerCase();
    if (!phone) continue;

    const limited = await rateLimit(`wa:${phone}`, 10, 60);
    if (!limited.allowed) continue;

    let body: string;

    if (/^(menu|help|salam|hi|hello|start)$/.test(text)) {
      body = helpMessage(baseUrl, "en");
    } else if (/status|order|حالت/.test(text)) {
      const { data: order } = await admin
        .from("orders")
        .select("order_number, status, total_minor, currency_exponent, currency")
        .eq("tenant_id", tenant.id as string)
        .eq("customer_phone", phone)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!order) {
        body = notFoundMessage("en");
      } else {
        const map: Record<string, "received" | "preparing" | "out_for_delivery" | "delivered" | "cancelled"> = {
          open: "received",
          sent_to_kitchen: "preparing",
          ready: "preparing",
          served: "delivered",
          completed: "delivered",
          voided: "cancelled",
        };

        body = orderMessage({
          orderNumber: Number(order.order_number),
          status: map[String(order.status)] ?? "received",
          totalMinor: Number(order.total_minor ?? 0),
          baseUrl,
        });
      }
    } else {
      body = helpMessage(baseUrl, "en");
    }

    const queued = await enqueueNotification({
      tenantId: tenant.id as string,
      event: "test",
      channel: "whatsapp",
      recipients: [`+${phone}`],
      body,
      dedupeKey: `wa-bot:${phone}:${Math.floor(Date.now() / 60_000)}`,
    });

    if (!queued.ok) logError("whatsapp.enqueue_failed", { error: queued.error });
    else info("whatsapp.reply_queued", { phone: phone.slice(0, 6) });
  }

  return NextResponse.json({ ok: true });
}

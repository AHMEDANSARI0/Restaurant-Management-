import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadKitchenTickets } from "@/lib/kds/data";

export const dynamic = "force-dynamic";

/**
 * Phase 53 — KDS ka live feed (Server-Sent Events).
 *
 * Kyun SSE aur Supabase Realtime nahi: har request khud DB se padhti hai, is liye yeh
 * kisi bhi hosting par chalta hai (multi-instance bhi), aur RLS/anon key ka jhanjhat
 * nahi. 4 second par poll hota hai; sirf tab event jata hai jab board badla ho.
 * Browser SSE na chale to KDS apne aap polling par gir jata hai (board ke andar).
 */
const POLL_MS = 4_000;
const HEARTBEAT_MS = 15_000;
const MAX_MS = 25 * 60_000;

export async function GET(): Promise<Response> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId || !session.branchId) {
    return new Response("unauthorized", { status: 401 });
  }

  const tenantId = session.tenantId;
  const branchId = session.branchId;

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let lastPayload = "";

      const send = (event: string, data: unknown) => {
        if (stopped) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const tick = async () => {
        try {
          const tickets = await loadKitchenTickets(tenantId, branchId);
          const payload = JSON.stringify(tickets);
          if (payload !== lastPayload) {
            lastPayload = payload;
            send("tickets", tickets);
          } else {
            send("tick", { at: new Date().toISOString() });
          }
        } catch {
          send("stream-error", { at: new Date().toISOString() });
        }
      };

      void tick();
      timer = setInterval(() => void tick(), POLL_MS);
      heartbeat = setInterval(() => {
        if (!stopped) controller.enqueue(encoder.encode(": ping\n\n"));
      }, HEARTBEAT_MS);

      setTimeout(() => {
        stopped = true;
        if (timer) clearInterval(timer);
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }, MAX_MS);
    },
    cancel() {
      stopped = true;
      if (timer) clearInterval(timer);
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

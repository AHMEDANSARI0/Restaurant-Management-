import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { dispatchPending } from "@/lib/notifications/send";
import { notifyDailySummary } from "@/lib/notifications/events";
import { buildOwnerMessage } from "@/lib/crm/format";
import { loadOwnerSummary } from "@/lib/crm/data";
import { translate, type Translate } from "@/lib/i18n";
import { info, error as logError } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MANAGER_ROLES = new Set(["owner", "manager"]);

function nowInKarachi(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());

  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? "00";
  return { date: `${pick("year")}-${pick("month")}-${pick("day")}`, time: `${pick("hour")}:${pick("minute")}` };
}

async function authorized(request: NextRequest): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const header =
    request.headers.get("x-cron-secret") ??
    (request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null);

  if (cronSecret && header && header === cronSecret) return true;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (session && MANAGER_ROLES.has(session.role)) return true;

  return false;
}

/**
 * Daily summary enqueue karta hai un tenants ke liye jinka waqt ho chuka hai
 * (dedupe key ki wajah se din mein sirf ek dafa jata hai).
 */
async function enqueueDueSummaries(): Promise<number> {
  const admin = createAdminClient();
  const { date, time } = nowInKarachi();

  const { data } = await admin
    .from("notification_settings")
    .select("tenant_id, daily_summary, daily_summary_time, locale, whatsapp_enabled, sms_enabled")
    .eq("daily_summary", true);

  const rows = (data ?? []) as Array<{
    tenant_id: string;
    daily_summary_time: string;
    locale: string;
    whatsapp_enabled: boolean;
    sms_enabled: boolean;
  }>;

  let queued = 0;

  for (const row of rows) {
    if (!row.whatsapp_enabled && !row.sms_enabled) continue;
    if ((row.daily_summary_time ?? "23:00").slice(0, 5) > time) continue;

    const { data: branches } = await admin
      .from("branches")
      .select("id, name")
      .eq("tenant_id", row.tenant_id)
      .eq("is_active", true);

    for (const branch of (branches ?? []) as Array<{ id: string; name: string }>) {
      const summary = await loadOwnerSummary(branch.id, date);
      if (!summary) continue;

      const locale = row.locale === "ur" ? "ur" : "en";
      const tr: Translate = (source, vars) => translate(locale, source, vars);
      const text = buildOwnerMessage(summary, branch.name, tr);

      const result = await notifyDailySummary({
        tenantId: row.tenant_id,
        branchId: branch.id,
        branchName: branch.name,
        summaryText: text,
        day: date,
        locale,
      });
      queued += result.queued;
    }
  }

  return queued;
}

/**
 * POST/GET /api/notifications/dispatch
 *
 * Outbox ke pending messages bhejta hai. Do tareeqe se chalta hai:
 *   1. Cron (Vercel cron / GitHub Action / cron-job.org):
 *        curl -X POST https://app/api/notifications/dispatch -H "x-cron-secret: $CRON_SECRET"
 *   2. Admin panel se "Abhi bhejein" button (PIN session owner/manager).
 */
async function handle(request: NextRequest): Promise<NextResponse> {
  if (!(await authorized(request))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const summaries = await enqueueDueSummaries();
    const result = await dispatchPending({ limit: 25 });

    info("notifications.dispatch", {
      summaries,
      processed: result.processed,
      sent: result.sent,
      failed: result.failed,
    });

    return NextResponse.json({ ok: true, summaries, ...result });
  } catch (error) {
    logError("notifications.dispatch_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json({ error: "dispatch-failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handle(request);
}

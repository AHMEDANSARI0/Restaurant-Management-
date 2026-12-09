import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { requireSensitive } from "@/lib/auth/permission-service";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { clearSecuritySettingsCache, loadSecuritySettings } from "@/lib/auth/security-settings";
import { ipFromHeaders, logSecurityEvent } from "@/lib/security/events";

/**
 * Phase 57 — security settings save.
 *
 * Ye teen settings jo seed mein thin magar kahin padhi nahi jati thin, ab asli
 * hain:
 *   pos_idle_timeout_minutes  — kitni der bina kaam ke lock
 *   pin_lockout_attempts      — kitni ghalat PIN ke baad band
 *   pin_lockout_minutes       — kitni der band
 * Plus `security.mfa` (2FA lazmi) aur `privacy.mask_pii` (phone/naam chhupana).
 *
 * Sirf `security.manage` (owner/manager) — aur har change audit mein jata hai,
 * kyunke idle timeout barhana asal mein "kamzor karna" hai.
 */

const bodySchema = z.object({
  idleMinutes: z.number().int().min(1).max(240),
  lockoutAttempts: z.number().int().min(1).max(20),
  lockoutMinutes: z.number().int().min(1).max(1440),
  mfaRequired: z.boolean(),
  maskPii: z.boolean(),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const settings = await loadSecuritySettings(session.tenantId);
  return NextResponse.json(settings);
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

  try {
    await requireSensitive({
      tenantId: session.tenantId,
      role: session.role,
      profileId: session.profileId,
      branchId: session.branchId,
      action: "security-settings",
      ip: ipFromHeaders(request.headers),
    });
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      return NextResponse.json(
        { error: "forbidden", message: tr("Only an owner or manager can change security settings.") },
        { status: 403 },
      );
    }
    throw err;
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const before = await loadSecuritySettings(session.tenantId);
  const admin = createAdminClient();

  const rows = [
    { key: "pos_idle_timeout_minutes", value: parsed.data.idleMinutes },
    { key: "pin_lockout_attempts", value: parsed.data.lockoutAttempts },
    { key: "pin_lockout_minutes", value: parsed.data.lockoutMinutes },
    { key: "security.mfa", value: parsed.data.mfaRequired },
    { key: "privacy.mask_pii", value: parsed.data.maskPii },
  ];

  const { error } = await admin.from("settings").upsert(
    rows.map((row) => ({
      tenant_id: session.tenantId,
      scope: "tenant",
      scope_id: "",
      key: row.key,
      value: row.value,
    })),
    { onConflict: "tenant_id,scope,scope_id,key" },
  );

  if (error) {
    logError("security.settings.save_failed", { message: error.message });
    return NextResponse.json(
      { error: "save_failed", message: tr("Could not save — please try again.") },
      { status: 500 },
    );
  }

  clearSecuritySettingsCache();

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: "security.settings_updated",
    entityType: "settings",
    entityId: "security",
    before,
    after: parsed.data,
    ip: ipFromHeaders(request.headers),
  });

  await logSecurityEvent({
    tenantId: session.tenantId,
    branchId: session.branchId,
    profileId: session.profileId,
    kind: "settings_changed",
    detail: { after: parsed.data },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({ ok: true, settings: parsed.data });
}

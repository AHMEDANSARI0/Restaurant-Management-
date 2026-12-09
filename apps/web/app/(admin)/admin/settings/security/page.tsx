import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { can } from "@/lib/auth/permissions";
import { loadGrantedKeys } from "@/lib/auth/permission-service";
import { isAlertKind, summarizeEvents, type SecurityEventKind, type SecurityEventRow } from "@/lib/security/event-kinds";
import { maskName } from "@/lib/security/mask";
import { lockCountdownText, lockedRemainingMs } from "@/lib/security/lockout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SecurityPanel } from "./security-panel";

export const dynamic = "force-dynamic";

/**
 * Phase 57 — Security screen.
 *
 * Yahan owner teen cheezein dekhta/set karta hai:
 *   1. Idle auto-lock, PIN lockout, 2FA lazmi hai ya nahi, PII masking.
 *   2. Apna 2FA (TOTP) — enroll/verify/disable.
 *   3. Aakhri security events — kis ne kab PIN galat maara, kaun andar aaya,
 *      kisi ne refund ki koshish ki to mana hua.
 *
 * Sirf `security.manage` wale andar aate hain; baqi ko 403 nahi, seedha
 * dashboard par bhej dete hain (unke liye ye screen bekaar hai).
 */
export default async function SecuritySettingsPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/settings/security");

  const actor = await getActor();
  const keys = await loadGrantedKeys(scope.tenantId, actor?.role ?? "");
  if (!can(actor?.role, "security.manage", keys)) redirect("/admin?denied=security");

  const admin = createAdminClient();
  const settings = await loadSecuritySettings(scope.tenantId);

  const [{ data: eventRows }, { data: mfaRow }] = await Promise.all([
    admin
      .from("security_events")
      .select("id, kind, profile_id, created_at, detail")
      .eq("tenant_id", scope.tenantId)
      .order("created_at", { ascending: false })
      .limit(40),
    actor?.profileId
      ? admin
          .from("profile_mfa")
          .select("enabled_at, last_used_at, failed_attempts, locked_until")
          .eq("tenant_id", scope.tenantId)
          .eq("profile_id", actor.profileId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const profileIds = Array.from(
    new Set((eventRows ?? []).map((row) => row.profile_id as string | null).filter(Boolean)),
  ) as string[];

  const { data: profileRows } = profileIds.length
    ? await admin.from("profiles").select("id, full_name, role").in("id", profileIds)
    : { data: [] };

  const nameById = new Map(
    (profileRows ?? []).map((row) => [row.id as string, (row.full_name as string) ?? ""]),
  );

  const events: SecurityEventRow[] = (eventRows ?? []).map((row) => ({
    id: row.id as string,
    kind: row.kind as SecurityEventKind,
    profileId: (row.profile_id as string | null) ?? null,
    profileName: row.profile_id ? maskName(nameById.get(row.profile_id as string) ?? "") : null,
    detail: (row.detail as Record<string, unknown> | null) ?? {},
    createdAt: row.created_at as string,
  }));

  const summary = summarizeEvents(events);
  const lockRemaining = lockedRemainingMs((mfaRow?.locked_until as string | null) ?? null, Date.now());

  return (
    <div className="flex flex-col gap-6">
      <PageIntro icon="shield" title={tr("Security")} hint={tr("Session lock, 2FA and who tried what")} />

      <SecurityPanel
        initial={{
          idleMinutes: settings.idleMinutes,
          lockoutAttempts: settings.lockout.attempts,
          lockoutMinutes: settings.lockout.minutes,
          mfaRequired: settings.mfaRequired,
          maskPii: settings.maskPii,
        }}
        role={actor?.role ?? ""}
        mfa={{
          enrolled: Boolean(mfaRow?.enabled_at),
          enabledAt: (mfaRow?.enabled_at as string | null) ?? null,
          lastUsedAt: (mfaRow?.last_used_at as string | null) ?? null,
          failedAttempts: Number(mfaRow?.failed_attempts ?? 0),
          lockedFor: lockRemaining > 0 ? lockCountdownText(lockRemaining) : null,
        }}
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Events (24h)")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{summary.total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Alerts")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums text-destructive">{summary.alerts}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Failed logins")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{summary.failures}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Last event")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">
              {summary.lastAt ? new Date(summary.lastAt).toLocaleString("en-PK") : tr("None yet")}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Recent security events")}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tr("No events yet. PIN unlocks, lockouts and blocked actions appear here.")}
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2">{tr("When")}</th>
                  <th className="py-2">{tr("Event")}</th>
                  <th className="py-2">{tr("Staff")}</th>
                  <th className="py-2">{tr("Detail")}</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id} className="border-t align-top">
                    <td className="py-2 text-xs text-muted-foreground">
                      {new Date(event.createdAt).toLocaleString("en-PK")}
                    </td>
                    <td className="py-2">
                      <Badge variant={isAlertKind(event.kind) ? "destructive" : "secondary"}>
                        {event.kind.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="py-2">{event.profileName ?? "—"}</td>
                    <td className="py-2 text-xs text-muted-foreground">
                      {Object.entries(event.detail)
                        .map(([key, value]) => `${key}: ${String(value)}`)
                        .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

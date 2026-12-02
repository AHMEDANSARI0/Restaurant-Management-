import { getLocale, getTranslations } from "next-intl/server";
import { getTr } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { pinLoginAction } from "../actions";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentTenant } from "@/lib/tenant";
import { authErrorKey } from "@/lib/auth-errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

type PinStaff = { id: string; full_name: string; role: string; branchIds: string[] };

type BranchOption = { id: string; name: string; code: string | null };

/**
 * Phase 13: staff ke saath uski allowed branches bhi — agar ek se zyada hain to
 * PIN form mein branch select dikhta hai (multi-branch staff).
 */
async function listPinStaff(tenantId: string): Promise<PinStaff[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, full_name, role, branch_id")
    .eq("tenant_id", tenantId)
    .not("pin_hash", "is", null)
    .eq("is_active", true)
    .order("full_name");

  const rows = data ?? [];
  if (rows.length === 0) return [];

  const { data: memberRows } = await admin
    .from("branch_members")
    .select("profile_id, branch_id")
    .eq("tenant_id", tenantId);

  const extra = new Map<string, string[]>();
  for (const row of (memberRows ?? []) as { profile_id: string; branch_id: string }[]) {
    extra.set(row.profile_id, [...(extra.get(row.profile_id) ?? []), row.branch_id]);
  }

  return rows.map((row) => ({
    id: row.id as string,
    full_name: row.full_name as string,
    role: row.role as string,
    branchIds: Array.from(
      new Set([...(row.branch_id ? [row.branch_id as string] : []), ...(extra.get(row.id as string) ?? [])]),
    ),
  }));
}

async function listTenantBranches(tenantId: string): Promise<BranchOption[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("branches")
    .select("id, name, code, is_active")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("created_at");
  return (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    code: (row.code as string | null) ?? null,
  }));
}

export default async function PinPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const t = await getTranslations("auth");
  const locale = await getLocale();
  const tr = await getTr();
  const params = await searchParams;
  const tenant = await getCurrentTenant();
  const staff = tenant ? await listPinStaff(tenant.id) : [];
  const branches = tenant ? await listTenantBranches(tenant.id) : [];
  const multiBranch = branches.length > 1;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <div className="mb-3 flex justify-end">
        <LanguageSwitcher current={locale} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("pinLogin")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={pinLoginAction} className="flex flex-col gap-4">
            {params.error && (
              <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                {t(authErrorKey(params.error) ?? "invalidCredentials")}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="profileId">{t("selectStaff")}</Label>
              <select
                id="profileId"
                name="profileId"
                required
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
              >
                <option value="">—</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.role})
                  </option>
                ))}
              </select>
            </div>
            {multiBranch && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="branchId">{tr("Branch")}</Label>
                <select
                  id="branchId"
                  name="branchId"
                  className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                  defaultValue={branches[0]?.id}
                >
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.code ? `${branch.name} · ${branch.code}` : branch.name}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {tr("Shift usi branch par khulegi jo yahan chuni hai.")}
                </p>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="pin">{t("pin")}</Label>
              <Input
                id="pin"
                name="pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                autoComplete="off"
              />
            </div>
            <Button type="submit" disabled={staff.length === 0}>
              {t("login")}
            </Button>
            {staff.length === 0 && (
              <p className="text-sm text-muted-foreground" role="status">
                {t("noStaff")}
              </p>
            )}
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

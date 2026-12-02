import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { createStaffAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ROLES } from "@restaurant/config";

export const dynamic = "force-dynamic";

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const tr = await getTr();
  const params = await searchParams;
  const slug = (await headers()).get("x-tenant-slug");
  const admin = createAdminClient();

  let staff: { id: string; full_name: string; role: string; is_active: boolean; phone: string | null }[] = [];
  let branches: { id: string; name: string }[] = [];
  if (slug) {
    const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug).single();
    if (tenant) {
      const { data } = await admin
        .from("profiles")
        .select("id, full_name, role, is_active, phone")
        .eq("tenant_id", tenant.id)
        .order("full_name");
      staff = data ?? [];
      const { data: branchData } = await admin
        .from("branches")
        .select("id, name")
        .eq("tenant_id", tenant.id)
        .eq("is_active", true);
      branches = branchData ?? [];
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro icon="id-badge" title={tr("Staff")} hint={tr("Kasai/waiter ka login aur PIN")} />
      {params.saved && (
        <p className="rounded-md bg-muted p-3 text-sm" role="status">Saved: {params.saved}</p>
      )}
      {params.error && (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          Error: {params.error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add staff member</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createStaffAction} className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName">Full name</Label>
              <Input id="fullName" name="fullName" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone">Phone</Label>
              <Input id="phone" name="phone" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="role">Role</Label>
              <select
                id="role"
                name="role"
                required
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
              >
                {ROLES.filter((r) => r !== "platform_admin" && r !== "customer").map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="branchId">Branch</Label>
              <select
                id="branchId"
                name="branchId"
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
              >
                <option value="">All branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pin">PIN (4-6 digits, optional)</Label>
              <Input id="pin" name="pin" inputMode="numeric" pattern="[0-9]{4,6}" />
            </div>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit">Create staff</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Team</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            {staff.map((s) => (
              <div key={s.id} className="flex items-center gap-3 rounded-md border p-3">
                <span className="font-medium">{s.full_name}</span>
                <Badge variant="secondary">{s.role}</Badge>
                <span className="text-sm text-muted-foreground">{s.phone ?? ""}</span>
                <span className="ms-auto">
                  <Badge variant={s.is_active ? "default" : "destructive"}>
                    {s.is_active ? "active" : "inactive"}
                  </Badge>
                </span>
              </div>
            ))}
            {staff.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Open via tenant subdomain to see staff.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

import { createAdminClient } from "@/lib/supabase/admin";
import { setTenantStatusAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AppShell } from "@/components/app-shell";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const locale = cookieStore.get("locale")?.value ?? "en";
  const admin = createAdminClient();

  const { data: tenants } = await admin
    .from("tenants")
    .select("id, slug, name, status, is_demo, created_at")
    .order("created_at", { ascending: false });

  return (
    <AppShell
      title="Platform Admin"
      locale={locale}
      nav={[{ href: "/platform", label: "Tenants" }]}
    >
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-bold">Tenants</h1>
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
            <CardTitle>All restaurants</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2">
              {(tenants ?? []).map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
                  <span className="font-medium">{t.name}</span>
                  <span className="text-sm text-muted-foreground">{t.slug}</span>
                  {t.is_demo && <Badge variant="secondary">demo</Badge>}
                  <Badge variant={t.status === "active" ? "default" : "destructive"}>
                    {t.status}
                  </Badge>
                  <div className="ms-auto flex gap-2">
                    {t.status !== "suspended" && (
                      <form action={setTenantStatusAction}>
                        <input type="hidden" name="tenantId" value={t.id} />
                        <input type="hidden" name="status" value="suspended" />
                        <Button size="sm" variant="destructive" type="submit">Suspend</Button>
                      </form>
                    )}
                    {t.status === "suspended" && (
                      <form action={setTenantStatusAction}>
                        <input type="hidden" name="tenantId" value={t.id} />
                        <input type="hidden" name="status" value="active" />
                        <Button size="sm" type="submit">Activate</Button>
                      </form>
                    )}
                  </div>
                </div>
              ))}
              {(tenants ?? []).length === 0 && (
                <p className="text-sm text-muted-foreground">No tenants yet. Run the seed.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

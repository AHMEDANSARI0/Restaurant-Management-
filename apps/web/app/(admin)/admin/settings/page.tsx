import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { SETTING_REGISTRY } from "@restaurant/settings-engine";
import { saveDraftAction, publishAction, rollbackAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const tr = await getTr();
  const params = await searchParams;
  const slug = (await headers()).get("x-tenant-slug");
  const admin = createAdminClient();

  let tenantId: string | null = null;
  if (slug) {
    const { data } = await admin.from("tenants").select("id").eq("slug", slug).single();
    tenantId = data?.id ?? null;
  }

  const { data: versions } = tenantId
    ? await admin
        .from("settings_versions")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("key")
        .order("version", { ascending: false })
    : { data: [] };

  return (
    <div className="flex flex-col gap-6">
      <PageIntro icon="sliders" title={tr("Settings")} hint={tr("Receipt, tax aur app setting")} />
      {params.saved && (
        <p className="rounded-md bg-muted p-3 text-sm" role="status">
          Saved: {params.saved}
        </p>
      )}
      {params.error && (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          Error: {params.error}
        </p>
      )}
      {!tenantId && (
        <p className="text-sm text-muted-foreground">
          Open via tenant subdomain (e.g. demo.localhost:3000) to edit settings.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>New draft</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveDraftAction} className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="key">Setting</Label>
              <select
                id="key"
                name="key"
                required
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
              >
                {SETTING_REGISTRY.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.key} ({d.scope})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="scope">Scope</Label>
              <select
                id="scope"
                name="scope"
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
              >
                <option value="tenant">tenant</option>
                <option value="branch">branch</option>
                <option value="order_type">order_type</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="scopeId">Scope ID (branch id / order type / empty)</Label>
              <Input id="scopeId" name="scopeId" defaultValue="" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="value">Value (JSON)</Label>
              <Input id="value" name="value" required placeholder='"PKR" / 15 / true' />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">Save draft</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Versions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3">
            {(versions ?? []).map((v) => (
              <div
                key={v.id}
                className="flex flex-wrap items-center gap-3 rounded-md border p-3"
              >
                <span className="font-mono text-sm">{v.key}</span>
                <Badge variant={v.status === "published" ? "default" : "secondary"}>
                  {v.status}
                </Badge>
                <span className="text-sm text-muted-foreground">v{v.version}</span>
                <code className="text-sm">{JSON.stringify(v.value)}</code>
                <div className="ms-auto flex gap-2">
                  {v.status === "draft" && (
                    <form action={publishAction}>
                      <input type="hidden" name="versionId" value={v.id} />
                      <Button size="sm" type="submit">Publish</Button>
                    </form>
                  )}
                  {v.status === "published" && (
                    <form action={rollbackAction}>
                      <input type="hidden" name="versionId" value={v.id} />
                      <Button size="sm" variant="outline" type="submit">Rollback to this</Button>
                    </form>
                  )}
                </div>
              </div>
            ))}
            {(versions ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">No versions yet.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

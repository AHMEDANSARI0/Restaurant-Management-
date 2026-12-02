import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function ThemePage() {
  const tr = await getTr();
  const slug = (await headers()).get("x-tenant-slug");
  const admin = createAdminClient();

  let themes: { id: string; name: string; is_active: boolean; version: number }[] = [];
  if (slug) {
    const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug).single();
    if (tenant) {
      const { data } = await admin
        .from("themes")
        .select("id, name, is_active, version")
        .eq("tenant_id", tenant.id)
        .order("name");
      themes = data ?? [];
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro icon="palette" title={tr("Theme")} hint={tr("Rang aur look badlein")} />
      <Card>
        <CardHeader>
          <CardTitle>Live preview — switch theme</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Switching theme changes the entire UI instantly — no code change. Owners pick
            tokens, never raw CSS.
          </p>
          <ThemeSwitcher />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Tenant themes (database)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            {themes.map((t) => (
              <div key={t.id} className="flex items-center gap-3 rounded-md border p-3">
                <span className="font-medium">{t.name}</span>
                {t.is_active && <Badge>Active</Badge>}
                <span className="text-sm text-muted-foreground">v{t.version}</span>
              </div>
            ))}
            {themes.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Open via tenant subdomain to see database themes.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

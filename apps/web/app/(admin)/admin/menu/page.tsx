import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { loadMenuAdmin } from "@/lib/menu/data";
import { MenuManager } from "@/components/menu/menu-manager";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  "no-tenant": "No tenant resolved for this address.",
  "invalid-category": "Category name was rejected.",
  "category-failed": "Could not save the category.",
  "category-not-empty": "Archive the items in this category first.",
  "invalid-item": "Item details were rejected.",
  "invalid-price": "Price must be a positive number.",
  "item-failed": "Could not save the item.",
  "invalid-availability": "Availability update was rejected.",
  "availability-failed": "Could not update availability.",
};

export default async function MenuAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const tr = await getTr();
  const { error } = await searchParams;
  const slug = (await headers()).get("x-tenant-slug");

  if (!slug) {
    return (
      <div className="space-y-4">
        <PageIntro icon="utensils" title={tr("Menu")} hint={tr("Items, price aur 86 (khatam) control")} />
      <Card>
        <CardHeader>
          <CardTitle>Menu</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">No tenant resolved for this address.</p>
        </CardContent>
      </Card>
      </div>
    );
  }

  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug).maybeSingle();

  if (!tenant) {
    return (
      <div className="space-y-4">
        <PageIntro icon="utensils" title={tr("Menu")} hint={tr("Items, price aur 86 (khatam) control")} />
      <Card>
        <CardHeader>
          <CardTitle>Menu</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Tenant not found.</p>
        </CardContent>
      </Card>
      </div>
    );
  }

  const data = await loadMenuAdmin(tenant.id);
  const message = error ? (ERRORS[error] ?? "Something went wrong.") : null;

  return (
    <div className="space-y-4">
      <PageIntro icon="utensils" title={tr("Menu")} hint={tr("Items, price aur 86 (khatam) control")} />
      {message && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {message}
        </p>
      )}
      <MenuManager data={data} />
    </div>
  );
}

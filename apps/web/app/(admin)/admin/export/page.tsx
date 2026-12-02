import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

const EXPORTS = [
  { key: "customers", label: "Customers", hint: "phone, name, points, spend, consent" },
  { key: "items", label: "Menu items", hint: "name, sku, price, availability" },
  { key: "ingredients", label: "Ingredients", hint: "unit, cost, reorder level" },
  { key: "stock_movements", label: "Stock ledger", hint: "har movement (append-only audit)" },
  { key: "orders", label: "Orders", hint: "business date, totals, status, source" },
  { key: "discounts", label: "Discounts", hint: "codes, usage, expiry" },
];

export default async function ExportPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/export");

  const admin = createAdminClient();
  const counts = await Promise.all(
    EXPORTS.map(async (item) => {
      const { count } = await admin
        .from(item.key)
        .select("*", { count: "exact", head: true })
        .eq("tenant_id", scope.tenantId);
      return { ...item, count: count ?? 0 };
    }),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="download" title={tr("Export")} hint={tr("Data bahar nikaalein (backup)")} />
        </div>
        <a href="/admin/import" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
          ← Import
        </a>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Poora tenant (JSON)")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {tr("Menu, orders, payments, customers, inventory, loyalty — sab kuch ek file mein.")}
          </p>
          <a
            href="/api/admin/export?entity=full"
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
          >
            Download full JSON
          </a>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ek ek entity</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2">Entity</th>
                <th className="py-2">{tr("Kya milta hai")}</th>
                <th className="py-2 text-right">Rows</th>
                <th className="py-2 text-right">Download</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((item) => (
                <tr key={item.key} className="border-t">
                  <td className="py-2 font-medium">{item.label}</td>
                  <td className="py-2 text-muted-foreground">{item.hint}</td>
                  <td className="py-2 text-right tabular-nums">{item.count}</td>
                  <td className="py-2 text-right">
                    <a href={`/api/admin/export?entity=${item.key}&format=csv`} className="underline">
                      CSV
                    </a>
                    <span className="mx-1 text-muted-foreground">·</span>
                    <a href={`/api/admin/export?entity=${item.key}&format=json`} className="underline">
                      JSON
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

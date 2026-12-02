import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { IMPORT_ENTITIES, entityLabel } from "@/lib/import/entities";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ImportWizard } from "@/components/import/import-wizard";
import { commitImportAction, previewImportAction, rollbackImportAction } from "./actions";

export const dynamic = "force-dynamic";

type BatchRow = {
  id: string;
  entity: string;
  file_name: string | null;
  status: string;
  row_count: number;
  ok_count: number;
  error_count: number;
  created_at: string;
  committed_at: string | null;
  rolled_back_at: string | null;
};

type RowLog = {
  row_no: number;
  status: string;
  message: string | null;
  raw: Record<string, unknown>;
};

export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string; ok?: string; error?: string; inserted?: string; failed?: string; removed?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/import");

  const admin = createAdminClient();

  const { data: recentData } = await admin
    .from("import_batches")
    .select("id, entity, file_name, status, row_count, ok_count, error_count, created_at, committed_at, rolled_back_at")
    .eq("tenant_id", scope.tenantId)
    .order("created_at", { ascending: false })
    .limit(8);

  const recent = (recentData ?? []) as BatchRow[];
  let batch: BatchRow | null = null;
  let rows: RowLog[] = [];

  if (params.batch && /^[0-9a-f-]{36}$/i.test(params.batch)) {
    const { data: batchData } = await admin
      .from("import_batches")
      .select("id, entity, file_name, status, row_count, ok_count, error_count, created_at, committed_at, rolled_back_at")
      .eq("tenant_id", scope.tenantId)
      .eq("id", params.batch)
      .maybeSingle();

    batch = (batchData as BatchRow | null) ?? null;

    if (batch) {
      const { data: rowData } = await admin
        .from("import_rows")
        .select("row_no, status, message, raw")
        .eq("tenant_id", scope.tenantId)
        .eq("batch_id", batch.id)
        .order("row_no")
        .limit(200);

      rows = (rowData ?? []) as RowLog[];
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="upload" title={tr("Import")} hint={tr("Excel/CSV se data laayein")} />
        </div>
        <a href="/admin/export" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
          Export →
        </a>
      </div>

      {params.ok === "committed" && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr("Import ho gaya — {inserted} rows save huin", { inserted: params.inserted ?? 0 })}
          {Number(params.failed ?? 0) > 0
            ? " " + tr("{count} failed (see reason below)", { count: params.failed ?? 0 })
            : ""}.
        </div>
      )}
      {params.ok === "rolled-back" && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          Rollback ho gaya — {params.removed ?? 0} rows hata di gayin.
        </div>
      )}
      {params.error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          Masla: {decodeURIComponent(params.error)}
        </div>
      )}

      {batch ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {entityLabel(batch.entity)} — {batch.file_name ?? "pasted data"}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {batch.row_count} rows · {batch.ok_count} ok · {batch.error_count} error
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={batch.status === "committed" ? "default" : batch.status === "rolled_back" ? "outline" : "secondary"}>
                {batch.status}
              </Badge>
              <a href="/admin/import" className="text-xs underline">
                {tr("naya import")}
              </a>
            </div>

            <div className="max-h-[50vh] overflow-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                  <tr>
                    <th className="p-2">Row</th>
                    <th className="p-2">Status</th>
                    <th className="p-2">Data</th>
                    <th className="p-2">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.row_no} className="border-t">
                      <td className="p-2 tabular-nums">{row.row_no}</td>
                      <td className="p-2">
                        <Badge variant={row.status === "error" ? "destructive" : row.status === "inserted" ? "default" : "outline"}>
                          {row.status}
                        </Badge>
                      </td>
                      <td className="max-w-xs truncate p-2 text-muted-foreground">
                        {Object.entries(row.raw ?? {})
                          .filter(([, value]) => value !== "")
                          .map(([key, value]) => `${key}: ${String(value)}`)
                          .join(" · ") || "—"}
                      </td>
                      <td className="p-2">{row.message ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-2">
              {batch.status === "preview" && (
                <form action={commitImportAction}>
                  <input type="hidden" name="batchId" value={batch.id} />
                  <Button type="submit">Commit karein ({batch.ok_count} rows)</Button>
                </form>
              )}
              {batch.error_count > 0 && (
                <a
                  href={`/api/admin/import/errors?batch=${batch.id}`}
                  className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
                >
                  Ghalat rows download (CSV · {batch.error_count})
                </a>
              )}
              {batch.status === "committed" && (
                <form action={rollbackImportAction}>
                  <input type="hidden" name="batchId" value={batch.id} />
                  <Button type="submit" variant="outline">
                    Rollback
                  </Button>
                </form>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Naya import")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ImportWizard entities={IMPORT_ENTITIES} action={previewImportAction} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Aakhri imports</CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi import nahi hua.")}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {recent.map((row) => (
                <li key={row.id} className="flex items-center justify-between border-b pb-1 last:border-0">
                  <a href={`/admin/import?batch=${row.id}`} className="hover:underline">
                    {entityLabel(row.entity)}
                    <span className="text-muted-foreground"> · {row.file_name ?? "pasted"}</span>
                  </a>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant={row.status === "committed" ? "default" : row.status === "rolled_back" ? "outline" : "secondary"}>
                      {row.status}
                    </Badge>
                    {new Date(row.created_at).toLocaleString("en-PK", { dateStyle: "short", timeStyle: "short" })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

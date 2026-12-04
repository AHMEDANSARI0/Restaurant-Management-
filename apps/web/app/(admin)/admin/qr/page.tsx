import QRCode from "qrcode";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { rotateTokenAction, saveWelcomeAction, toggleOrderingAction } from "./actions";
import { tableLinksForTenant } from "@/lib/qr/data";

export const dynamic = "force-dynamic";

const ERROR_TEXT: Record<string, string> = {
  "no-tenant": "Tenant subdomain se kholna zaroori hai (e.g. demo.localhost:3000).",
  "toggle-failed": "Ordering ka status change nahi hua.",
  "rotate-failed": "Link rotate nahi hua.",
  "welcome-failed": "Welcome message save nahi hua.",
};

export default async function QrPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; toggled?: string; rotated?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="qr" title={tr("QR menu")} hint={tr("Customer apne phone se order kare")} />

        <p className="text-sm text-muted-foreground">{ERROR_TEXT["no-tenant"]}</p>
      </div>
    );
  }

  const admin = createAdminClient();
  const { data: branch } = await admin
    .from("branches")
    .select("public_token, online_ordering_enabled, public_welcome")
    .eq("tenant_id", scope.tenantId)
    .eq("id", scope.branchId)
    .maybeSingle();

  const token = branch?.public_token as string | undefined;
  const enabled = Boolean(branch?.online_ordering_enabled);

  const host = (await headers()).get("host") ?? "localhost:3000";
  const protocol = host.includes("localhost") || host.startsWith("127.") ? "http" : "https";
  const menuUrl = token ? `${protocol}://${host}/m/${token}` : null;

  const qrDataUrl = menuUrl
    ? await QRCode.toDataURL(menuUrl, { width: 320, margin: 1, errorCorrectionLevel: "M" })
    : null;

  // Phase 46.5: table cards ab `/t/<signed-token>` hain — purane `/m/?table=` cards band
  const baseUrl = `${protocol}://${host}`;
  const tableLinks = await tableLinksForTenant(scope.tenantId, baseUrl);
  const firstTableQr = tableLinks[0]
    ? await QRCode.toDataURL(tableLinks[0].url, { width: 320, margin: 1, errorCorrectionLevel: "M" })
    : null;

  const { data: recent } = await admin
    .from("orders")
    .select("order_number, status, total_minor, created_at, customer_name")
    .eq("tenant_id", scope.tenantId)
    .eq("branch_id", scope.branchId)
    .eq("source", "qr")
    .order("created_at", { ascending: false })
    .limit(10);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageIntro icon="qr" title={tr("QR menu")} hint={tr("Customer apne phone se order kare")} />

            <Card>
              <CardHeader>
                <CardTitle>{tr("Table cards (naya)")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="rounded-md border border-amber-500/50 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                  {tr("Purane table cards (`/m/...`) band ho gaye — har table ka naya card print karein.")}
                </p>

                {tableLinks.length === 0 ? (
                  <p className="text-muted-foreground">{tr("Koi active table nahi mili.")}</p>
                ) : (
                  <>
                    <ul className="space-y-1">
                      {tableLinks.map((link) => (
                        <li key={link.tableId} className="flex flex-wrap items-center justify-between gap-2 border-b pb-1 last:border-0">
                          <span className="font-medium">{link.label}</span>
                          <a className="text-xs underline" href={link.url} target="_blank" rel="noreferrer">
                            {tr("Open")}
                          </a>
                        </li>
                      ))}
                    </ul>
                    {firstTableQr ? (
                      <div className="flex items-center gap-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={firstTableQr} alt={tr("Table QR")} className="h-28 w-28 rounded border" />
                        <p className="text-xs text-muted-foreground">
                          {tr("Ye pehli table ka card hai — print page se sab tables ke cards nikaal lein.")}
                        </p>
                      </div>
                    ) : null}
                  </>
                )}
              </CardContent>
            </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Table cards (naya)")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="rounded-md border border-amber-500/50 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            {tr("Purane table cards (`/m/...`) band ho gaye — har table ka naya card print karein.")}
          </p>

          {tableLinks.length === 0 ? (
            <p className="text-muted-foreground">{tr("Koi active table nahi mili.")}</p>
          ) : (
            <>
              <ul className="space-y-1">
                {tableLinks.map((link) => (
                  <li key={link.tableId} className="flex flex-wrap items-center justify-between gap-2 border-b pb-1 last:border-0">
                    <span className="font-medium">{link.label}</span>
                    <a className="text-xs underline" href={link.url} target="_blank" rel="noreferrer">
                      {tr("Open")}
                    </a>
                  </li>
                ))}
              </ul>
              {firstTableQr ? (
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={firstTableQr} alt={tr("Table QR")} className="h-28 w-28 rounded border" />
                  <p className="text-xs text-muted-foreground">
                    {tr("Ye pehli table ka card hai — print page se sab tables ke cards nikaal lein.")}
                  </p>
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
        <Badge variant={enabled ? "default" : "secondary"}>
          {enabled ? "online ordering ON" : "online ordering OFF"}
        </Badge>
      </div>

      {params.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERROR_TEXT[params.error] ?? "Kuch ghalat ho gaya.")}
        </p>
      )}
      {params.toggled && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          Online ordering {params.toggled === "on" ? "chalu" : "band"} ho gaya.
        </p>
      )}
      {params.rotated === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Naya link ban gaya — purana QR ab kaam nahi karega, naye QR print karein.")}
        </p>
      )}
      {params.saved === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Welcome message save ho gaya.")}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Guest link</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-3">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrDataUrl} alt="QR menu code" width={260} height={260} className="rounded-md border p-2" />
            ) : (
              <p className="text-sm text-muted-foreground">{tr("Link generate nahi ho saka.")}</p>
            )}

            {menuUrl && (
              <>
                <code className="w-full break-all rounded bg-secondary p-2 text-xs">{menuUrl}</code>
                <div className="flex w-full gap-2">
                  <a
                    href={menuUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border px-3 text-sm"
                  >
                    Menu kholein
                  </a>
                  <a
                    href={`/admin/qr/print?url=${encodeURIComponent(menuUrl)}`}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border px-3 text-sm"
                  >
                    Print card
                  </a>
                </div>
              </>
            )}

            <p className="text-xs text-muted-foreground">
              {tr("Ye QR har table par rakh dein. Guest scan kar ke khud order karega — order seedha KDS par aayega.")}
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Settings</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <form action={toggleOrderingAction}>
                <input type="hidden" name="next" value={enabled ? "false" : "true"} />
                <Button type="submit" variant={enabled ? "outline" : "default"} className="min-h-[44px] w-full">
                  {enabled ? tr("Online ordering band karein") : tr("Online ordering chalu karein")}
                </Button>
              </form>

              <form action={saveWelcomeAction} className="flex flex-col gap-2">
                <Label htmlFor="welcome">{tr("Guest ke liye welcome message")}</Label>
                <Input
                  id="welcome"
                  name="welcome"
                  maxLength={200}
                  defaultValue={(branch?.public_welcome as string | null) ?? ""}
                  placeholder={tr("Table se order karein — khana tayyar hone par bata denge.")}
                />
                <Button type="submit" variant="outline" className="min-h-[44px]">
                  Save message
                </Button>
              </form>

              <form action={rotateTokenAction}>
                <Button type="submit" variant="outline" className="min-h-[44px] w-full">
                  {tr("Link rotate karein (purana QR band)")}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent QR orders</CardTitle>
            </CardHeader>
            <CardContent>
              {!recent || recent.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Abhi tak koi QR order nahi aya.")}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {recent.map((row) => (
                    <li key={`${row.order_number}`} className="flex justify-between border-b py-1 last:border-0">
                      <span>
                        #{row.order_number as number}{" "}
                        <span className="text-muted-foreground">{row.customer_name as string | null}</span>
                      </span>
                      <span className="tabular-nums">{row.status as string}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadTableBoard } from "@/lib/tables/data";
import { shiftTargets, tableLabel, waiterText } from "@/lib/tables/board";
import { listServiceStaff } from "@/lib/tables/service";
import { loadServiceRequests } from "@/lib/tables/sessions-data";
import { serviceKindLabelKey } from "@/lib/tables/sessions";
import { formatMoney } from "@/lib/inventory/format";
import { loadPosSettings } from "@/lib/pos/settings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icon } from "@/components/icons";
import {
  assignWaiterAction,
  closeSessionAction,
  createTableAction,
  openSessionAction,
  resolveServiceRequestAction,
  moveTableOrdersAction,
  rotateTableTokenAction,
  setTableActiveAction,
  updateTableAction,
} from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  created: "Table add ho gayi — ab POS par nazar aayegi.",
  updated: "Table ki tafseel save ho gayi.",
  archived: "Table band kar di gayi (purana record safe hai).",
  restored: "Table dobara chalu hai.",
  rotated: "Naya QR ban gaya — purana QR ab kaam nahi karega.",
  waiter: "Waiter assign ho gaya.",
  "waiter-cleared": "Table ab kisi waiter ki nahi.",
  move: "Order doosri table par shift ho gaye.",
  merge: "Do tables jod di gayin — ab ek hi bill hai.",
};

const ERRORS: Record<string, string> = {
  "invalid-code": "Table ka code theek nahi (A-Z, 0-9, dash; 1 se 12 harf).",
  "code-taken": "Is code ki table pehle se mojood hai.",
  "invalid-table": "Ye table mojood nahi.",
  "save-failed": "Save nahi hua — dobara koshish karein.",
  "invalid-waiter": "Ye waiter mojood nahi ya active nahi.",
  "assign-failed": "Waiter assign nahi hua.",
  "same-table": "Wahi table chuni hai — doosri table chunein.",
  "target-inactive": "Jis table par shift karna hai wo band hai.",
  "nothing-to-move": "Is table par koi chalu order nahi.",
  "move-failed": "Order shift nahi ho sake — dobara koshish karein.",
};

export default async function TablesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; code?: string; moved?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/tables");

  const [board, settings, staff, serviceRequests] = await Promise.all([
    loadTableBoard(scope.tenantId, scope.branchId, { includeInactive: true }),
    loadPosSettings(scope.tenantId, scope.branchId),
    listServiceStaff(scope.tenantId),
    loadServiceRequests(scope.tenantId, scope.branchId),
  ]);

  const exponent = settings.currency.exponent;
  const money = (minor: number) => formatMoney(minor, exponent);
  const active = board.tables.filter((table) => table.isActive);
  const archived = board.tables.filter((table) => !table.isActive);
  const nextCode = `T${active.length + 1}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageIntro icon="table" title={tr("Tables")} hint={tr("Dine-in tables aur har table ka QR")} />
        <a
          href="#add-table"
          className="flex h-10 items-center gap-1.5 rounded-md border px-3 text-sm"
        >
          <Icon name="plus-circle" className="size-4 text-muted-foreground" />
          {tr("Add table")}
        </a>
      </div>

      {params.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[params.error] ?? "Kuch ghalat ho gaya.")}
        </p>
      )}
      {params.saved && MESSAGES[params.saved] && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm text-secondary-foreground">
          {tr(MESSAGES[params.saved])}
        </p>
      )}

      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant="secondary">
          {active.length} {tr("tables")}
        </Badge>
        <Badge variant={board.summary.busy > 0 ? "default" : "outline"}>
          {board.summary.busy} {tr("busy")}
        </Badge>
        <Badge variant="outline">
          {board.summary.free} {tr("free")}
        </Badge>
        {board.summary.dueMinor > 0 && (
          <Badge variant="destructive">
            {tr("Due")} {money(board.summary.dueMinor)}
          </Badge>
        )}
        <a href="/admin/tables/qr" className="ms-auto flex items-center gap-1 underline">
          <Icon name="qr" className="size-4" />
          {tr("Print all QR codes")}
        </a>
      </div>

      {serviceRequests.length > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{tr("Table requests")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {serviceRequests.map((request) => (
              <form
                key={request.id}
                action={resolveServiceRequestAction}
                className="flex items-center justify-between gap-2 rounded-md bg-background/60 px-2 py-1.5 text-sm"
              >
                <span>
                  <strong>{request.tableCode}</strong> · {tr(serviceKindLabelKey(request.kind))}
                  {request.note ? ` · ${request.note}` : ""}
                </span>
                <input type="hidden" name="requestId" value={request.id} />
                <Button type="submit" variant="outline" className="min-h-[40px]">
                  {tr("Done")}
                </Button>
              </form>
            ))}
          </CardContent>
        </Card>
      )}

      <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((table) => (
          <Card key={table.id} className={table.busy ? "border-primary/40" : undefined}>
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Icon name="table" className="size-4 text-muted-foreground" />
                {table.code}
              </CardTitle>
              <Badge variant={table.busy ? "default" : "secondary"}>
                {table.busy ? tr("busy") : tr("free")}
              </Badge>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <p className="text-muted-foreground">
                {[tableLabel(table), `${table.seats} ${tr("seats")}`, table.zone]
                  .filter((part) => Boolean(part) && part !== table.code)
                  .join(" · ")}
              </p>

              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <Icon name="users" className="size-3.5" />
                {waiterText(table) ? waiterText(table) : tr("No waiter")}
              </p>

              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {table.busy ? (
                  <form action={closeSessionAction}>
                    <input type="hidden" name="tableId" value={table.id} />
                    <input type="hidden" name="reason" value="paid" />
                    <Button type="submit" variant="outline" className="min-h-[40px] text-xs">
                      {tr("Close session")}
                    </Button>
                  </form>
                ) : (
                  <form action={openSessionAction} className="flex items-center gap-1.5">
                    <input type="hidden" name="tableId" value={table.id} />
                    <input
                      name="guests"
                      type="number"
                      min={1}
                      max={99}
                      defaultValue={table.seats}
                      aria-label={tr("Guests")}
                      className="min-h-[40px] w-16 rounded-md border bg-background px-2 text-sm"
                    />
                    <Button type="submit" className="min-h-[40px] text-xs">
                      {tr("Open session")}
                    </Button>
                  </form>
                )}
              </div>

              {table.busy ? (
                <p className="tabular-nums">
                  {tr("Bill so far")} <strong>{money(table.openTotalMinor)}</strong>
                  {table.dueMinor !== table.openTotalMinor && (
                    <span className="text-destructive"> · {tr("Due")} {money(table.dueMinor)}</span>
                  )}
                </p>
              ) : (
                <p className="text-muted-foreground">{tr("No open order")}</p>
              )}

              {table.busy && table.openOrders > 1 && (
                <p className="text-xs text-muted-foreground">
                  {table.openOrders} {tr("orders")}
                </p>
              )}

              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-muted-foreground">{tr("Edit")}</summary>
                <form action={updateTableAction} className="mt-2 flex flex-col gap-2">
                  <input type="hidden" name="tableId" value={table.id} />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`name-${table.id}`}>{tr("Name")}</Label>
                      <Input
                        id={`name-${table.id}`}
                        name="name"
                        defaultValue={table.name ?? ""}
                        maxLength={40}
                        placeholder={table.code}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`seats-${table.id}`}>{tr("Seats")}</Label>
                      <Input
                        id={`seats-${table.id}`}
                        name="seats"
                        type="number"
                        min={1}
                        max={99}
                        defaultValue={table.seats}
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`zone-${table.id}`}>{tr("Zone")}</Label>
                    <Input
                      id={`zone-${table.id}`}
                      name="zone"
                      defaultValue={table.zone ?? ""}
                      maxLength={40}
                      placeholder={tr("Ground, Terrace…")}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" className="min-h-[40px] flex-1">
                      {tr("Save")}
                    </Button>
                  </div>
                </form>

                {/* Phase 23 — is table ka waiter */}
                <form action={assignWaiterAction} className="mt-2 flex items-end gap-1">
                  <input type="hidden" name="tableId" value={table.id} />
                  <label className="flex flex-1 flex-col gap-1">
                    <span className="text-xs text-muted-foreground">{tr("Waiter")}</span>
                    <select
                      name="waiterId"
                      defaultValue={table.waiterId ?? ""}
                      className="h-10 w-full rounded-md border bg-card px-2 text-sm"
                    >
                      <option value="">{tr("No waiter")}</option>
                      {staff.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button type="submit" variant="outline" className="min-h-[40px] text-xs">
                    {tr("Assign")}
                  </Button>
                </form>

                {/* Phase 23 — order doosri table par (move / merge) */}
                {table.busy ? (
                  <form action={moveTableOrdersAction} className="mt-2 flex items-end gap-1">
                    <input type="hidden" name="fromTableId" value={table.id} />
                    <label className="flex flex-1 flex-col gap-1">
                      <span className="text-xs text-muted-foreground">{tr("Move / merge to")}</span>
                      <select
                        name="toTableId"
                        required
                        defaultValue=""
                        className="h-10 w-full rounded-md border bg-card px-2 text-sm"
                      >
                        <option value="" disabled>
                          {tr("Pick a table")}
                        </option>
                        {shiftTargets(active, table.id).map((target) => (
                          <option key={target.id} value={target.id}>
                            {target.code}
                            {target.busy ? ` · ${tr("busy")}` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button type="submit" variant="outline" className="min-h-[40px] text-xs">
                      {tr("Move")}
                    </Button>
                  </form>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">{tr("Nothing to move yet.")}</p>
                )}

                <div className="mt-2 flex flex-wrap gap-2">
                  <a
                    href={`/admin/tables/qr?only=${table.id}`}
                    className="flex min-h-[40px] items-center gap-1 rounded-md border px-2 text-xs"
                  >
                    <Icon name="qr" className="size-3.5" />
                    {tr("QR")}
                  </a>
                  <form action={rotateTableTokenAction}>
                    <input type="hidden" name="tableId" value={table.id} />
                    <Button type="submit" variant="outline" className="min-h-[40px] text-xs">
                      {tr("New QR")}
                    </Button>
                  </form>
                  <form action={setTableActiveAction}>
                    <input type="hidden" name="tableId" value={table.id} />
                    <input type="hidden" name="active" value="false" />
                    <Button type="submit" variant="outline" className="min-h-[40px] text-xs">
                      {tr("Close table")}
                    </Button>
                  </form>
                </div>
              </details>
            </CardContent>
          </Card>
        ))}

        {active.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {tr("No tables yet — add the first one below")}
          </p>
        )}
      </section>

      <Card id="add-table">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Add table")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createTableAction} className="grid gap-2 sm:grid-cols-4">
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-code">{tr("Code")}</Label>
              <Input
                id="new-code"
                name="code"
                required
                maxLength={12}
                defaultValue={params.error === "code-taken" ? (params.code ?? "") : nextCode}
                placeholder="T7"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-name">{tr("Name (optional)")}</Label>
              <Input id="new-name" name="name" maxLength={40} placeholder={tr("Window side")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-seats">{tr("Seats")}</Label>
              <Input id="new-seats" name="seats" type="number" min={1} max={99} defaultValue={4} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-zone">{tr("Zone")}</Label>
              <Input id="new-zone" name="zone" maxLength={40} placeholder={tr("Ground")} />
            </div>
            <div className="sm:col-span-4">
              <Button type="submit" className="min-h-[44px] w-full sm:w-auto">
                {tr("Add table")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {archived.length > 0 && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm text-muted-foreground">
            {tr("Closed tables")} ({archived.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {archived.map((table) => (
              <li key={table.id} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {table.code}
                  {table.name ? ` · ${table.name}` : ""}
                </span>
                <form action={setTableActiveAction}>
                  <input type="hidden" name="tableId" value={table.id} />
                  <input type="hidden" name="active" value="true" />
                  <Button type="submit" variant="outline" className="min-h-[36px] text-xs">
                    {tr("Restore")}
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-xs text-muted-foreground">
        {tr("A table frees up as soon as every order on it is paid.")}
      </p>
    </div>
  );
}

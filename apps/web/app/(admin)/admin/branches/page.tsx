import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { formatMoney, formatPercentFromBps } from "@/lib/inventory/format";
import { clampRange, monthRange, todayISO } from "@/lib/expenses/format";
import {
  listBranches,
  listBranchMembers,
  listTenantStaff,
  loadBranchOverview,
} from "@/lib/branches/data";
import { branchMarginBps, totalsFromOverview } from "@/lib/branches/scope";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  assignMembersAction,
  createBranchAction,
  switchBranchAction,
  updateBranchAction,
} from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  created: "Branch ban gayi — ab switcher se us par ja sakte hain.",
  updated: "Branch ki tafseel save ho gayi.",
  members: "Staff assignment save ho gaya.",
};

const ERRORS: Record<string, string> = {
  "no-tenant": "Tenant resolve nahi hua.",
  invalid: "Form ki values theek nahi hain.",
  "invalid-branch": "Ye branch mojood nahi ya band hai.",
};

export default async function BranchesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/branches");

  const today = todayISO();
  const month = monthRange(today);
  const range = clampRange({ from: month.from, to: month.to }, today);

  const [branches, overview, staff, members] = await Promise.all([
    listBranches(scope.tenantId),
    loadBranchOverview(scope.tenantId, { today, from: range.from, to: range.to }),
    listTenantStaff(scope.tenantId),
    listBranchMembers(scope.tenantId),
  ]);

  const totals = totalsFromOverview(overview);
  const savedKey = params.saved ?? params.ok;
  const message = savedKey ? MESSAGES[savedKey] : null;
  const errorKey = params.error;
  const errorText = errorKey
    ? (ERRORS[errorKey] ?? errorKey)
    : null;

  const assignable = staff.filter((person) => person.role !== "owner");

  return (
    <div className="flex flex-col gap-5">
      <div>
        <PageIntro icon="building" title={tr("Branches")} hint={tr("Doosri branch jodein ya badlein")} />
      </div>

      {message && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(message)}
        </div>
      )}
      {errorText && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {tr("Kuch ghalat hua:")} {errorText}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Branch comparison")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Aaj ka kaam aur is mahine ka hisaab — {from} se {to} tak.", { from: range.from, to: range.to })}
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead>
              <tr className="border-b text-start text-xs uppercase text-muted-foreground">
                <th className="py-2 pe-3 text-start">{tr("Branch")}</th>
                <th className="py-2 pe-3 text-end">{tr("Staff")}</th>
                <th className="py-2 pe-3 text-end">{tr("Aaj orders")}</th>
                <th className="py-2 pe-3 text-end">{tr("Aaj sales")}</th>
                <th className="py-2 pe-3 text-end">{tr("Month sales")}</th>
                <th className="py-2 pe-3 text-end">{tr("Kharcha")}</th>
                <th className="py-2 pe-3 text-end">{tr("Net profit")}</th>
                <th className="py-2 pe-3 text-end">{tr("Margin")}</th>
                <th className="py-2 text-end">{tr("Kaam")}</th>
              </tr>
            </thead>
            <tbody>
              {overview.map((row) => {
                const isActiveBranch = row.branchId === scope.branchId;
                return (
                  <tr key={row.branchId} className="border-b last:border-0">
                    <td className="py-2 pe-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{row.name}</span>
                        {row.code && <Badge variant="outline">{row.code}</Badge>}
                        {!row.isActive && <Badge variant="destructive">{tr("band")}</Badge>}
                        {isActiveBranch && <Badge variant="secondary">{tr("chuni hui")}</Badge>}
                      </div>
                      {row.city && <p className="text-xs text-muted-foreground">{row.city}</p>}
                    </td>
                    <td className="py-2 pe-3 text-end tabular-nums">{row.staffCount}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{row.todayOrders}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(row.todaySalesMinor)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(row.periodSalesMinor)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(row.periodExpensesMinor)}</td>
                    <td
                      className={`py-2 pe-3 text-end tabular-nums ${
                        row.periodNetProfitMinor >= 0 ? "text-emerald-600" : "text-destructive"
                      }`}
                    >
                      {formatMoney(row.periodNetProfitMinor)}
                    </td>
                    <td className="py-2 pe-3 text-end tabular-nums">{formatPercentFromBps(branchMarginBps(row))}</td>
                    <td className="py-2 text-end">
                      <form action={switchBranchAction}>
                        <input type="hidden" name="branch" value={row.branchId} />
                        <Button variant="outline" size="sm" type="submit" disabled={!row.isActive || isActiveBranch}>
                          {isActiveBranch ? tr("Yehi chuni hui") : tr("Is branch par jayein")}
                        </Button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-medium">
                <td className="py-2 pe-3">{tr("Total ({count} branches)", { count: totals.branches })}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{totals.staffCount}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{totals.todayOrders}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(totals.todaySalesMinor)}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(totals.periodSalesMinor)}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(totals.periodExpensesMinor)}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{formatMoney(totals.periodNetProfitMinor)}</td>
                <td className="py-2 pe-3 text-end tabular-nums">
                  {formatPercentFromBps(
                    totals.periodSalesMinor > 0
                      ? Math.round((totals.periodNetProfitMinor / totals.periodSalesMinor) * 10_000)
                      : 0,
                  )}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Nayi branch banayein")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Code khaali chhor dein to khud ban jayega (MAIN, BR-2 …).")}
          </p>
        </CardHeader>
        <CardContent>
          <form action={createBranchAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="sm:col-span-2">
              <Label htmlFor="name">{tr("Naam")}</Label>
              <Input id="name" name="name" required minLength={2} maxLength={80} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="code">{tr("Code")}</Label>
              <Input id="code" name="code" placeholder="GLN-02" maxLength={12} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="city">{tr("City")}</Label>
              <Input id="city" name="city" maxLength={60} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="phone">{tr("Phone")}</Label>
              <Input id="phone" name="phone" placeholder="+9221…" maxLength={20} className="mt-1" />
            </div>
            <div className="sm:col-span-2 lg:col-span-5">
              <Button type="submit">{tr("Branch banayein")}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        {branches.map((branch) => {
          const assigned = new Set(members[branch.id] ?? []);
          return (
            <Card key={branch.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base">{branch.name}</CardTitle>
                  {branch.code && <Badge variant="outline">{branch.code}</Badge>}
                  {branch.isActive ? (
                    <Badge variant="secondary">{tr("chalu")}</Badge>
                  ) : (
                    <Badge variant="destructive">{tr("band")}</Badge>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {tr("Staff: {count}", { count: branch.staffCount })}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <form action={updateBranchAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <input type="hidden" name="branchId" value={branch.id} />
                  <div className="sm:col-span-2">
                    <Label htmlFor={`name-${branch.id}`}>{tr("Naam")}</Label>
                    <Input
                      id={`name-${branch.id}`}
                      name="name"
                      defaultValue={branch.name}
                      required
                      minLength={2}
                      maxLength={80}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`code-${branch.id}`}>{tr("Code")}</Label>
                    <Input
                      id={`code-${branch.id}`}
                      name="code"
                      defaultValue={branch.code ?? ""}
                      maxLength={12}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`city-${branch.id}`}>{tr("City")}</Label>
                    <Input
                      id={`city-${branch.id}`}
                      name="city"
                      defaultValue={branch.city ?? ""}
                      maxLength={60}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`phone-${branch.id}`}>{tr("Phone")}</Label>
                    <Input
                      id={`phone-${branch.id}`}
                      name="phone"
                      defaultValue={branch.phone ?? ""}
                      maxLength={20}
                      className="mt-1"
                    />
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-4">
                    <input
                      id={`active-${branch.id}`}
                      name="isActive"
                      type="checkbox"
                      defaultChecked={branch.isActive}
                      className="size-4"
                    />
                    <Label htmlFor={`active-${branch.id}`}>{tr("Branch chalu hai")}</Label>
                  </div>
                  <div className="flex items-end">
                    <Button variant="outline" size="sm" type="submit">
                      {tr("Save karein")}
                    </Button>
                  </div>
                </form>

                <form action={assignMembersAction} className="border-t pt-3">
                  <input type="hidden" name="branchId" value={branch.id} />
                  <p className="text-sm font-medium">{tr("Is branch par kaun kaam karta hai")}</p>
                  <p className="mb-2 text-xs text-muted-foreground">
                    {tr("Owner ko assign karne ki zaroorat nahi — usko saari branches dikhti hain.")}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {assignable.length === 0 && (
                      <p className="text-xs text-muted-foreground">{tr("Abhi koi staff nahi.")}</p>
                    )}
                    {assignable.map((person) => (
                      <label key={person.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="profileIds"
                          value={person.id}
                          defaultChecked={assigned.has(person.id)}
                          className="size-4"
                        />
                        <span>
                          {person.fullName}
                          <span className="ms-1 text-xs text-muted-foreground">({person.role})</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <Button variant="outline" size="sm" type="submit" className="mt-3">
                    {tr("Assignment save karein")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

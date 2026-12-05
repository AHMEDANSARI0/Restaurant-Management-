import Link from "next/link";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadOnboarding, STEP_LABELS } from "@/lib/platform/health";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { dismissOnboardingAction } from "./actions";

export const dynamic = "force-dynamic";

/** Phase 47.4 — naye tenant ka 6 qadam ka raasta. */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/onboarding");

  const state = await loadOnboarding(scope.tenantId);
  const done = state.steps.filter((step) => step.done).length;

  return (
    <div className="space-y-4">
      <PageIntro icon="rocket" title={tr("Shuruat")} hint={tr("Naye tenant ke 6 qadam")} />

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Save ho gaya")}</p>
      ) : null}
      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua — dobara koshish karein.")}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Aapki tayari")}: {state.score}% ({done}/{state.steps.length || 6})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="h-2 w-full rounded-full bg-muted">
            <div className="h-2 rounded-full bg-primary" style={{ width: `${state.score}%` }} />
          </div>

          <ul className="space-y-2">
            {state.steps.map((step) => {
              const label = STEP_LABELS[step.key];
              return (
                <li key={step.key} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                  <Badge variant={step.done ? "default" : "secondary"}>{step.done ? tr("Ho gaya") : tr("Baqi")}</Badge>
                  <span className="font-medium">{tr(label?.title ?? step.key)}</span>
                  <span className="text-xs text-muted-foreground">{tr(label?.hint ?? "")}</span>
                  {!step.done && label ? (
                    <Link href={label.href} className="text-xs underline">
                      {tr("Yahan jayein")}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {state.nextStep && STEP_LABELS[state.nextStep] ? (
            <p className="rounded-md bg-muted p-2 text-xs">
              {tr("Agla qadam")}:{" "}
              <Link href={STEP_LABELS[state.nextStep].href} className="font-medium underline">
                {tr(STEP_LABELS[state.nextStep].title)}
              </Link>
            </p>
          ) : (
            <p className="text-sm text-emerald-700">{tr("Sab qadam poore — ab roz ka kaam shuru karein.")}</p>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span>
              {tr("Menu items")}: {state.menuItems}
            </span>
            <span>
              {tr("Tables")}: {state.tables}
            </span>
            <span>
              {tr("Staff")}: {state.staff}
            </span>
            <span>
              {tr("Orders")}: {state.orders}
            </span>
          </div>

          {!state.dismissed ? (
            <form action={dismissOnboardingAction}>
              <Button type="submit" variant="outline" className="min-h-[40px]">
                {tr("Checklist band karein")}
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { AppShell } from "@/components/app-shell";
import { Icon } from "@/components/icons";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { canUseAdmin, homeForRole } from "@/lib/auth/roles";
import { buildAdminNav } from "@/lib/nav/admin-nav";
import { isNavItemVisible } from "@/lib/modules/nav-filter";
import { loadTenantModules } from "@/lib/modules/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { logoutAction } from "../../(auth)/actions";

/**
 * Phase 18 — halka, saaf admin shell.
 *
 *   - Sidebar chhoti: har item bas icon + naam (description hata di), groups
 *     dropdown ban gaye (pehla khula, baqi band).
 *   - Mobile: sidebar ki jagah header ke neeche ek dropdown "Menu".
 *   - Role guard: waiter/kitchen/cashier is area mein aa hi nahi sakte — unhe
 *     seedha POS/KDS par bhej diya jata hai.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();

  if (!actor) redirect("/login");
  if (!canUseAdmin(actor.role)) redirect(homeForRole(actor.role));

  const tr = await getTr();
  const cookieStore = await cookies();
  const locale = cookieStore.get("locale")?.value ?? "en";
  const scope = await resolveAdminScope();

  // Phase 58 — jo module tenant ke paas nahi, us ka link sidebar mein bhi nahi.
  // (API par bhi gate hai — `requireModule` — ye sirf "dead UI" na dikhne ke liye.)
  let navVisible: ((href: string) => boolean) | undefined;
  if (scope) {
    const admin = createAdminClient();
    const { data: tenant } = await admin.from("tenants").select("plan_id").eq("id", scope.tenantId).maybeSingle();
    const modules = await loadTenantModules(scope.tenantId, (tenant?.plan_id as string | null) ?? null);
    navVisible = (href: string) => isNavItemVisible(href, modules.has);
  }

  return (
    <AppShell
      title="Restaurant SaaS"
      locale={locale}
      branches={scope?.branches}
      activeBranchId={scope?.branchId}
      branchLabel={tr("Branch")}
      inactiveBranchLabel={tr("inactive")}
      menuLabel={tr("Open menu")}
      nav={buildAdminNav(tr, navVisible)}
      actions={
        <form action={logoutAction}>
          <button
            type="submit"
            aria-label={tr("Logout")}
            title={tr("Logout")}
            className="flex size-9 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Icon name="log-out" className="size-4" />
          </button>
        </form>
      }
    >
      {children}
    </AppShell>
  );
}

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

  return (
    <AppShell
      title="Restaurant SaaS"
      locale={locale}
      branches={scope?.branches}
      activeBranchId={scope?.branchId}
      branchLabel={tr("Branch")}
      inactiveBranchLabel={tr("inactive")}
      menuLabel={tr("Open menu")}
      nav={buildAdminNav(tr)}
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

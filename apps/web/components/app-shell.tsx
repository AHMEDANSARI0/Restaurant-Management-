import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { LanguageSwitcher } from "@/components/language-switcher";
import { BranchSwitcher } from "@/components/branch-switcher";
import { Icon, type IconName } from "@/components/icons";
import type { BranchOption } from "@/lib/branches/scope";

export interface NavItem {
  href: string;
  label: string;
  /** Sirf hover tooltip / page ki line ke liye — sidebar mein nahi dikhti. */
  hint?: string;
  /** SVG icon ka naam (components/icons.tsx) — emoji nahi. */
  icon?: IconName;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
  /** Group khula ho kar aaye (sirf pehla group). */
  defaultOpen?: boolean;
}

type ShellNav = NavItem[] | NavGroup[];

function isGroups(nav: ShellNav): nav is NavGroup[] {
  return nav.length > 0 && (nav[0] as NavGroup).items !== undefined;
}

/**
 * Phase 18 — ek nav item: bas icon + naam. Koi description nahi (sidebar halka).
 * Description chahiye to hover par `title` tooltip milti hai.
 */
function NavLink({ item, onNavigate }: { item: NavItem; onNavigate?: string }) {
  return (
    <Link
      href={item.href}
      title={item.hint}
      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium leading-none text-foreground/80 hover:bg-muted hover:text-foreground"
    >
      {item.icon ? (
        <Icon name={item.icon} className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <span className="size-4 shrink-0" aria-hidden />
      )}
      <span className="truncate">{item.label}</span>
      {onNavigate && <span className="sr-only">{onNavigate}</span>}
    </Link>
  );
}

function NavBody({ nav }: { nav: ShellNav }) {
  if (!isGroups(nav)) {
    return (
      <div className="flex flex-col gap-0.5">
        {nav.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5">
      {nav.map((group, index) => (
        <details
          key={group.title}
          className="side-group"
          open={group.defaultOpen ?? index === 0}
        >
          <summary className="flex cursor-pointer select-none items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:bg-muted">
            <Icon name="chevron-right" className="side-chev size-3" />
            <span className="truncate">{group.title}</span>
          </summary>
          <div className="flex flex-col gap-0.5 pb-1">
            {group.items.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

export function AppShell({
  title,
  nav,
  locale,
  branches,
  activeBranchId,
  branchLabel,
  inactiveBranchLabel,
  menuLabel = "Menu",
  actions,
  children,
}: {
  title: string;
  nav: ShellNav;
  locale: string;
  branches?: BranchOption[];
  activeBranchId?: string;
  branchLabel?: string;
  inactiveBranchLabel?: string;
  /** Mobile drawer ka button label ("Open menu"). */
  menuLabel?: string;
  /** Header ke right side: logout wagaira. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-background/95 px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <span className="font-heading text-[15px] font-bold tracking-tight">{title}</span>
        <div className="ms-auto flex items-center gap-1.5">
          {branches && branches.length > 0 && activeBranchId && (
            <div className="hidden sm:block">
              <BranchSwitcher
                branches={branches}
                activeBranchId={activeBranchId}
                label={branchLabel ?? "Branch"}
                inactiveLabel={inactiveBranchLabel ?? "inactive"}
              />
            </div>
          )}
          <LanguageSwitcher current={locale} />
          <div className="hidden sm:block">
            <ThemeSwitcher />
          </div>
          {actions}
        </div>
      </header>

      {/* Mobile: ek dropdown menu (sidebar jagah nahi leta) */}
      <details className="border-b bg-background md:hidden">
        <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2.5 text-sm font-medium">
          <Icon name="menu" className="size-4" />
          {menuLabel}
          <Icon name="chevron-right" className="side-chev ms-auto size-3.5 text-muted-foreground" />
        </summary>
        <nav className="border-t p-2" aria-label={title}>
          <NavBody nav={nav} />
        </nav>
      </details>

      <div className="flex flex-1 flex-col md:flex-row">
        <nav
          className="hidden w-56 shrink-0 border-e bg-background p-2 md:block lg:w-60"
          aria-label={title}
        >
          <NavBody nav={nav} />
        </nav>
        <main className="min-w-0 flex-1 p-3 md:p-5">{children}</main>
      </div>
    </div>
  );
}

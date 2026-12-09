import { MODULE_CODES, moduleDefinition, type ModuleCode } from "@/lib/modules/registry";
import type { AdminNavGroup, AdminNavItem } from "@/lib/nav/admin-nav";

/**
 * Phase 58 — nav entitlements se (pure).
 *
 * Rule: jo module tenant ke paas nahi, us ka link sidebar mein bhi nahi. Isse
 * "dead UI" khatam hota hai: owner ko woh screen nahi dikhti jo khul hi nahi
 * sakti, aur jab module on kare to link khud wapas aa jata hai (nav static hai,
 * filter runtime par hota hai).
 *
 * `hint` module definition mein path prefix hoti hai (`["/admin/discounts"]`).
 */

export type NavFilter = {
  /** Kis path ke liye kaun sa module. */
  moduleFor: (href: string) => ModuleCode | null;
  /** Ye module chal raha hai? */
  has: (code: ModuleCode) => boolean;
  /** Frozen modules kabhi hide nahi hote agar enable hon (warna owner confuse ho). */
  keepCore?: boolean;
};

const CORE_AREAS = ["/admin", "/admin/reports"];

function bestModuleFor(href: string, modules: readonly ModuleCode[]): ModuleCode | null {
  let best: ModuleCode | null = null;
  let bestLength = 0;

  for (const code of modules) {
    const definition = moduleDefinition(code);
    for (const prefix of definition.hint ?? []) {
      if (href === prefix || href.startsWith(`${prefix}/`)) {
        if (prefix.length > bestLength) {
          best = code;
          bestLength = prefix.length;
        }
      }
    }
  }

  return best;
}

/**
 * Sab se specific prefix jeetta hai (`/admin/print` → printing, na ke `/admin`
 * wala core admin module) — isi liye `bestModuleFor` use hota hai, registry ki
 * tarteeb nahi.
 */
function moduleForHref(href: string): ModuleCode | null {
  return bestModuleFor(href, MODULE_CODES);
}

/** Ek item dikhe ya na dikhe. */
export function isNavItemVisible(
  href: string,
  has: (code: ModuleCode) => boolean,
): boolean {
  if (CORE_AREAS.includes(href)) return true;

  const code = moduleForHref(href);
  if (!code) return true; // jo module map nahi, wo hamesha dikhta hai (core screens)
  return has(code);
}

/** Poora nav filter — khali group bhi chale jate hain. */
export function filterAdminNav(
  nav: AdminNavGroup[],
  has: (code: ModuleCode) => boolean,
): AdminNavGroup[] {
  const out: AdminNavGroup[] = [];

  for (const group of nav) {
    const items: AdminNavItem[] = group.items.filter((item) => isNavItemVisible(item.href, has));
    if (items.length > 0) out.push({ ...group, items });
  }

  return out;
}

/**
 * "Modules" screen par har module ke saath: nav mein kitne links hain aur kitne
 * filhal dikh rahe hain — owner ko asar samajh aata hai.
 */
export function moduleImpact(
  nav: AdminNavGroup[],
  enabled: readonly ModuleCode[],
): Array<{ code: ModuleCode; links: number; visible: boolean }> {
  const enabledSet = new Set(enabled);
  const all = nav.flatMap((group) => group.items.map((item) => item.href));

  return (["deals", "gift_cards", "inventory", "delivery", "khata", "multi_branch", "tips", "ledger"] as ModuleCode[]).map(
    (code) => {
      const definition = moduleDefinition(code);
      const links = all.filter((href) =>
        (definition.hint ?? []).some((prefix) => href === prefix || href.startsWith(`${prefix}/`)),
      ).length;

      return { code, links, visible: enabledSet.has(code) };
    },
  );
}

export { bestModuleFor };

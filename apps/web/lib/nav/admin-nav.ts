import type { IconName } from "@/components/icons";

/**
 * Phase 18 — admin ka saara navigation ek hi jagah, data ki shakl mein.
 *
 * Yahan sirf keys (Roman Urdu) hain; screen par `tr()` se proper English ya
 * proper Urdu jata hai. Har item ke saath `hint` hai — wo sidebar mein **nahi**
 * dikhti (Phase 18: sidebar halka), sirf hover tooltip aur page ke upar wali
 * line (PageIntro) ke liye use hoti hai.
 */

export type AdminNavItem = {
  href: string;
  label: string;
  hint?: string;
  icon?: IconName;
};

export type AdminNavGroup = {
  title: string;
  /** Pehla group khula, baqi band — sidebar chhota rehta hai. */
  defaultOpen?: boolean;
  items: AdminNavItem[];
};

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    title: "Roz ka kaam",
    defaultOpen: true,
    items: [
      { href: "/admin", label: "Dashboard", hint: "Aaj ki sale, munafa aur zaroori baatein", icon: "home" },
      { href: "/admin/tables", label: "Tables", hint: "Dine-in tables aur har table ka QR", icon: "table" },
      { href: "/admin/reports", label: "Reports", hint: "Sale, orders aur din ka hisaab", icon: "bar-chart" },
      { href: "/admin/day-close", label: "Din band karein", hint: "Cash gin kar din ka hisaab band", icon: "moon" },
    ],
  },
  {
    title: "Menu aur stock",
    items: [
      { href: "/admin/menu", label: "Menu", hint: "Items, price aur 86 (khatam) control", icon: "utensils" },
      { href: "/admin/inventory", label: "Stock", hint: "Maal kitna hai, kya kharidna hai", icon: "box" },
      { href: "/admin/inventory/recipes", label: "Recipes", hint: "Ek plate mein kitna maal lagta hai", icon: "book" },
    ],
  },
  {
    title: "Customers",
    items: [
      { href: "/admin/customers", label: "Customers", hint: "Kaun kitni dafa aaya, kitna kharch kiya", icon: "users" },
      { href: "/admin/loyalty", label: "Loyalty", hint: "Points aur vouchers ka program", icon: "gift" },
      { href: "/admin/campaigns", label: "Campaigns", hint: "Sab customers ko offer bhejein", icon: "megaphone" },
    ],
  },
  {
    title: "Paisa",
    items: [
      { href: "/admin/pnl", label: "Munafa / nuqsan", hint: "Kamai, kharcha aur bacha hua", icon: "trending-up" },
      { href: "/admin/expenses", label: "Kharcha", hint: "Kiraya, bijli, tankha wagaira", icon: "receipt" },
      { href: "/admin/refunds", label: "Refunds", hint: "Paise wapas kiye gaye orders", icon: "rotate-ccw" },
      { href: "/admin/discounts", label: "Discounts", hint: "Coupon aur chhoot ke code", icon: "tag" },
    ],
  },
  {
    title: "Advanced (setup)",
    items: [
      { href: "/admin/branches", label: "Branches", hint: "Doosri branch jodein ya badlein", icon: "building" },
      { href: "/admin/staff", label: "Staff", hint: "Kasai/waiter ka login aur PIN", icon: "id-badge" },
      { href: "/admin/notifications", label: "Notifications", hint: "WhatsApp/SMS par khabar", icon: "bell" },
      { href: "/admin/qr", label: "QR menu", hint: "Customer apne phone se order kare", icon: "qr" },
      { href: "/admin/summary", label: "Daily summary", hint: "Roz ka summary ka text", icon: "clipboard" },
      { href: "/admin/import", label: "Import", hint: "Excel/CSV se data laayein", icon: "upload" },
      { href: "/admin/export", label: "Export", hint: "Data bahar nikaalein (backup)", icon: "download" },
      { href: "/admin/settings", label: "Settings", hint: "Receipt, tax aur app setting", icon: "sliders" },
      { href: "/admin/theme", label: "Theme", hint: "Rang aur look badlein", icon: "palette" },
      { href: "/admin/audit", label: "Audit log", hint: "Kaun ne kya badla — poora record", icon: "history" },
    ],
  },
];

export type NavItemView = { href: string; label: string; hint?: string; icon?: IconName };
export type NavGroupView = { title: string; defaultOpen: boolean; items: NavItemView[] };

/** Translation lagakar shell ke liye tayyar nav. */
export function buildAdminNav(tr: (source: string) => string): NavGroupView[] {
  return ADMIN_NAV.map((group) => ({
    title: tr(group.title),
    defaultOpen: Boolean(group.defaultOpen),
    items: group.items.map((item) => ({
      href: item.href,
      label: tr(item.label),
      hint: item.hint ? tr(item.hint) : undefined,
      icon: item.icon,
    })),
  }));
}

/** Kitne areas hain (tests/docs ke liye). */
export function adminNavItemCount(): number {
  return ADMIN_NAV.reduce((total, group) => total + group.items.length, 0);
}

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
      { href: "/admin/delivery", label: "Delivery", hint: "Rider ko order, pata aur halat", icon: "truck" },
      { href: "/admin/reservations", label: "Reservations", hint: "Pehle se aane wale aur khare mehman", icon: "calendar" },
      { href: "/admin/reports", label: "Reports", hint: "Sale, orders aur din ka hisaab", icon: "bar-chart" },
      { href: "/admin/reports/live", label: "Live board", hint: "Abhi ka haal — sale, open orders, tip", icon: "activity" },
      { href: "/admin/reports/library", label: "Report library", hint: "11 reports, har ek CSV ke saath", icon: "file-text" },
      { href: "/admin/reports/xz", label: "X / Z report", hint: "Din ke beech ka X, band hone par Z", icon: "printer" },
      { href: "/admin/reports/tips", label: "Tip pool", hint: "Kis staff ne kitni tip li, pool ka hisaab", icon: "hand-coins" },
      { href: "/admin/day-close", label: "Din band karein", hint: "Cash gin kar din ka hisaab band", icon: "moon" },
    ],
  },
  {
    title: "Menu aur stock",
    items: [
      { href: "/admin/menu", label: "Menu", hint: "Items, price aur 86 (khatam) control", icon: "utensils" },
      { href: "/admin/menu/branch-prices", label: "Branch prices", hint: "Har branch ka apna rate", icon: "price-tags" },
      { href: "/admin/inventory", label: "Stock", hint: "Maal kitna hai, kya kharidna hai", icon: "box" },
      { href: "/admin/inventory/recipes", label: "Recipes", hint: "Ek plate mein kitna maal lagta hai", icon: "book" },
      { href: "/admin/inventory/wastage", label: "Wastage", hint: "Kya zaya hua, kitne ka, kis wajah se", icon: "trash" },
    ],
  },
  {
    title: "Customers",
    items: [
      { href: "/admin/customers", label: "Customers", hint: "Kaun kitni dafa aaya, kitna kharch kiya", icon: "users" },
      { href: "/admin/loyalty", label: "Loyalty", hint: "Points aur vouchers ka program", icon: "gift" },
      { href: "/admin/campaigns", label: "Campaigns", hint: "Sab customers ko offer bhejein", icon: "megaphone" },
      { href: "/admin/website", label: "Website", hint: "Apni website ke pages, sections aur SEO", icon: "globe" },
      { href: "/admin/ordering", label: "Online ordering", hint: "Busy pause, pickup slots, OTP aur tracking", icon: "flame" },
      { href: "/admin/reviews", label: "Reviews", hint: "Guest reviews — approve, hide ya jawab", icon: "star" },
      { href: "/admin/inbox", label: "Inbox", hint: "Website se aaye paigham", icon: "mail" },
    ],
  },
  {
    title: "Paisa",
    items: [
      { href: "/admin/pnl", label: "Munafa / nuqsan", hint: "Kamai, kharcha aur bacha hua", icon: "trending-up" },
      { href: "/admin/expenses", label: "Kharcha", hint: "Kiraya, bijli, tankha wagaira", icon: "receipt" },
      { href: "/admin/payables", label: "Payables", hint: "Supplier ko kitna dena hai, kab tak", icon: "wallet" },
      { href: "/admin/accounting", label: "Hisab band", hint: "Mahina band karein aur cash book dekhein", icon: "ban" },
      { href: "/admin/ledger", label: "Daybook", hint: "Har sale, kharcha aur refund — debit aur credit barabar", icon: "scale" },
      { href: "/admin/payment-claims", label: "Payment claims", hint: "Customer ne pay kiya — confirm karein", icon: "check" },
      { href: "/admin/credit-notes", label: "Credit notes", hint: "Supplier ka bill kam karein", icon: "file-minus" },
      { href: "/admin/recurring-expenses", label: "Recurring kharche", hint: "Kiraya, bijli, salary — har mahine khud", icon: "repeat" },
      { href: "/admin/petty-cash", label: "Petty cash", hint: "Chhota cash box — chai, rickshaw, sabzi", icon: "plus-circle" },
      { href: "/admin/fiscal-invoices", label: "Fiscal invoices", hint: "Gapless invoice number + FBR stub", icon: "file-check" },
      { href: "/admin/refunds", label: "Refunds", hint: "Paise wapas kiye gaye orders", icon: "rotate-ccw" },
      { href: "/admin/discounts", label: "Discounts", hint: "Coupon aur chhoot ke code", icon: "tag" },
      { href: "/admin/deals", label: "Deals", hint: "Combo aur happy hour ka rate", icon: "layers" },
      { href: "/admin/gift-cards", label: "Gift cards", hint: "Card issue karein, balance dekhein", icon: "gift-card" },
    ],
  },
  {
    title: "Advanced (setup)",
    items: [
      { href: "/admin/branches", label: "Branches", hint: "Doosri branch jodein ya badlein", icon: "building" },
      { href: "/admin/staff", label: "Staff", hint: "Kasai/waiter ka login aur PIN", icon: "id-badge" },
      { href: "/admin/reports/team", label: "Waiter performance", hint: "Kis ne kitne order liye, kitni tip", icon: "check-circle" },
      { href: "/admin/reports/tax", label: "Tax summary", hint: "GST return ke liye rate wise tax", icon: "banknote" },
      { href: "/admin/notifications", label: "Notifications", hint: "WhatsApp/SMS par khabar", icon: "bell" },
      { href: "/admin/print", label: "Printers", hint: "Counter, kitchen aur bar ke printer", icon: "printer-stack" },
      { href: "/admin/alerts", label: "Alerts", hint: "Void, refund aur cash ki shak wali baatein", icon: "alert-triangle" },
      { href: "/admin/qr", label: "QR menu", hint: "Customer apne phone se order kare", icon: "qr" },
      { href: "/admin/summary", label: "Daily summary", hint: "Roz ka summary ka text", icon: "clipboard" },
      { href: "/admin/import", label: "Import", hint: "Excel/CSV se data laayein", icon: "upload" },
      { href: "/admin/export", label: "Export", hint: "Data bahar nikaalein (backup)", icon: "download" },
      { href: "/admin/settings", label: "Settings", hint: "Receipt, tax aur app setting", icon: "sliders" },
      { href: "/admin/settings/security", label: "Security", hint: "Session lock, 2FA and who tried what", icon: "shield" },
      { href: "/admin/theme", label: "Theme", hint: "Rang aur look badlein", icon: "palette" },
      { href: "/admin/billing", label: "Mera plan", hint: "Plan, limits aur upgrade", icon: "credit-card" },
      { href: "/admin/onboarding", label: "Shuruat", hint: "Naye tenant ke 6 qadam", icon: "rocket" },
      { href: "/admin/support", label: "Madad", hint: "Support se baat, platform ke paigham", icon: "lifebuoy" },
      { href: "/admin/khata", label: "Khata", hint: "Udhaar, wasooli aur aging", icon: "notebook" },
      { href: "/admin/data", label: "Mera data", hint: "Backup, credit note, account band", icon: "database" },
      { href: "/admin/audit", label: "Audit log", hint: "Kaun ne kya badla — poora record", icon: "history" },
    ],
  },
];

export type NavItemView = { href: string; label: string; hint?: string; icon?: IconName };
export type NavGroupView = { title: string; defaultOpen: boolean; items: NavItemView[] };

/**
 * Translation lagakar shell ke liye tayyar nav.
 *
 * Phase 58 — entitlements se nav.
 *
 * `isVisible` optional hai: admin layout tenant ke modules deta hai aur jo module
 * off ho us ka link nahi dikhta. Default (undefined) = sab dikhein, is liye purane
 * callers aur tests waisay hi chalte hain.
 */
export function buildAdminNav(
  tr: (source: string) => string,
  isVisible?: (href: string) => boolean,
): NavGroupView[] {
  const groups = isVisible
    ? ADMIN_NAV.map((group) => ({ ...group, items: group.items.filter((item) => isVisible(item.href)) })).filter(
        (group) => group.items.length > 0,
      )
    : ADMIN_NAV;

  return groups.map((group) => ({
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

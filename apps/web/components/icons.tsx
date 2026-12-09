import type { ReactNode, SVGProps } from "react";

/**
 * Phase 16.1 — inline SVG icons (emoji ki jagah).
 *
 * Sab icons 24×24 grid par hain, `currentColor` se rang lete hain (theme ke saath
 * chalte hain) aur screen reader ke liye chhupe hue hain (`aria-hidden`) — matlab
 * har icon ke saath asli label text hota hai, sirf icon par nahi.
 *
 * Naam ka matlab hi icon hai: `box` = stock, `megaphone` = campaigns,
 * `rotate-ccw` = refunds, `ban` = 86 (kuch nahi bacha) wagaira.
 */

const PATHS: Record<string, ReactNode> = {
  home: (
    <>
      <path d="M3 10.8 12 3l9 7.8" />
      <path d="M5 9.6V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.6" />
    </>
  ),
  // Phase 47 — plan/billing (credit-card), support (lifebuoy), announce (megaphone2 alag)
  "credit-card": (
    <>
      <path d="M3 6.5h18v11H3z" />
      <path d="M3 10.5h18" />
      <path d="M6.5 14.5h3" />
    </>
  ),
  // Phase 57 — security (shield) aur lock screen (lock)
  shield: (
    <>
      <path d="M12 3.2 19 6v5.6c0 4.3-2.9 7.4-7 9.2-4.1-1.8-7-4.9-7-9.2V6z" />
      <path d="m9.2 12.2 2 2 3.6-3.9" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="9.5" rx="1.8" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
      <path d="M12 14.4v2.2" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6.2" rx="7.5" ry="2.9" />
      <path d="M4.5 6.2v11.6c0 1.6 3.4 2.9 7.5 2.9s7.5-1.3 7.5-2.9V6.2" />
      <path d="M4.5 12c0 1.6 3.4 2.9 7.5 2.9s7.5-1.3 7.5-2.9" />
    </>
  ),
  rocket: (
    <>
      <path d="M13.5 4.5c3-1.5 6-1 6-1s.5 3-1 6c-1.4 2.8-4.2 5-7 6.5L8 12.5C9.5 9.7 10.7 5.9 13.5 4.5z" />
      <path d="M8 12.5 4.5 14l1.5-4M11.5 16l-1.5 3.5L14 18" />
      <circle cx="15" cy="8.5" r="1.3" />
    </>
  ),
  lifebuoy: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.6" />
      <path d="M5.6 5.6l3.8 3.8M14.6 14.6l3.8 3.8M18.4 5.6l-3.8 3.8M9.4 14.6l-3.8 3.8" />
    </>
  ),
  // Phase 46.6 — reviews (star) aur website inbox (mail)
  star: (
    <path d="M12 3.4l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6L3.4 9.7l6-.8z" />
  ),
  mail: (
    <>
      <path d="M3 6.5h18v11H3z" />
      <path d="M3.4 7l8.6 6.2L20.6 7" />
    </>
  ),
  "bar-chart": (
    <>
      <path d="M4 20V11" />
      <path d="M10 20V4" />
      <path d="M16 20v-6" />
      <path d="M2.5 20h19" />
    </>
  ),
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  utensils: (
    <>
      <path d="M3.2 2.5v6.2a2.4 2.4 0 0 0 2.4 2.4h1.6a2.4 2.4 0 0 0 2.4-2.4V2.5" />
      <path d="M6.4 2.5v19" />
      <path d="M20.8 14.6V2.5a4.6 4.6 0 0 0-4.6 4.6v6.3a2.2 2.2 0 0 0 2.2 2.2h2.4z" />
      <path d="M20.8 14.6v6.9" />
    </>
  ),
  // Phase 22 — mez (dine-in table): tabletop + do paye + cross bar
  table: (
    <>
      <path d="M3 9.5h18" />
      <path d="M6 9.5V20" />
      <path d="M18 9.5V20" />
      <path d="M8.5 15h7" />
    </>
  ),
  box: (
    <>
      <path d="M21 8.2v7.6a1 1 0 0 1-.5.9l-8 4.4a1 1 0 0 1-1 0l-8-4.4a1 1 0 0 1-.5-.9V8.2a1 1 0 0 1 .5-.9l8-4.4a1 1 0 0 1 1 0l8 4.4a1 1 0 0 1 .5.9z" />
      <path d="M3.3 7.6 12 12.1l8.7-4.5" />
      <path d="M12 12.1V21" />
    </>
  ),
  // Phase 55 — reports (activity = live board, file-text = report library, printer = X/Z,
  // hand-coins = tip pool)
  activity: (
    <>
      <path d="M3 12h3.2l2.3-6.2 4 12.4 2.4-6.2H21" />
    </>
  ),
  "file-text": (
    <>
      <path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
      <path d="M14 3.5V8h4.5" />
      <path d="M9 12h6M9 15.5h6" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V4h10v4" />
      <path d="M5 8h14a2 2 0 0 1 2 2v6h-4v4H7v-4H3v-6a2 2 0 0 1 2-2z" />
      <path d="M7 16h10" />
    </>
  ),
  "hand-coins": (
    <>
      <path d="M3 12.5h3.5l3 3h5.5l3-3H21" />
      <path d="M3 12.5V19h18v-6.5" />
      <circle cx="9" cy="6.5" r="2.5" />
      <path d="M15 9h4M15 6.5h4M15 4h4" />
    </>
  ),
  scale: (
    <>
      <path d="M12 4v16" />
      <path d="M7 20h10" />
      <path d="M5 8h14" />
      <path d="M5 8 2.5 14h5z" />
      <path d="M19 8l-2.5 6h5z" />
    </>
  ),
  notebook: (
    <>
      <path d="M7 4h12v16H7z" />
      <path d="M4.5 4.5v15" />
      <path d="M9.5 9h6M9.5 13h6" />
    </>
  ),
  book: (
    <>
      <path d="M12 6.6C10 5.1 7.5 4.4 4 4.4v13.2c3.5 0 6 .7 8 2.2 2-1.5 4.5-2.2 8-2.2V4.4c-3.5 0-6 .7-8 2.2z" />
      <path d="M12 6.6v13.2" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-1.8a4 4 0 0 0-4-4H6.5a4 4 0 0 0-4 4V21" />
      <circle cx="9.2" cy="7.4" r="3.9" />
      <path d="M22 21v-1.8a4 4 0 0 0-3-3.85" />
      <path d="M16.2 3.3a3.9 3.9 0 0 1 0 7.5" />
    </>
  ),
  gift: (
    <>
      <rect x="3" y="8.5" width="18" height="12.5" rx="1.5" />
      <path d="M3 13.5h18" />
      <path d="M12 8.5V21" />
      <path d="M12 8.5c-1.6 0-4.6-.4-4.6-2.6A1.9 1.9 0 0 1 9.3 4c1.6 1.2 2.7 4.5 2.7 4.5z" />
      <path d="M12 8.5c1.6 0 4.6-.4 4.6-2.6A1.9 1.9 0 0 0 14.7 4C13.1 5.2 12 8.5 12 8.5z" />
    </>
  ),
  megaphone: (
    <>
      <path d="M3.2 10.8 20.4 5.4v13.2L3.2 13.2z" />
      <path d="M3.2 10.8v2.4" />
      <path d="M11.6 17.6a3 3 0 1 1-5.7-1.5" />
      <path d="M20.4 9.4v5.2" />
    </>
  ),
  wallet: (
    <>
      <path d="M3 7.8h18v10.7A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z" />
      <path d="M3 7.8 6.6 3.4h10.8L21 7.8" />
      <circle cx="16.2" cy="13.6" r="1.2" />
    </>
  ),
  banknote: (
    <>
      <rect x="2.2" y="6" width="19.6" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M6.2 12h.01" />
      <path d="M17.8 12h.01" />
    </>
  ),
  "trending-up": (
    <>
      <path d="M22 7 13.5 15.5 8.5 10.5 2 17" />
      <path d="M16.5 7H22v5.5" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 2.6h12a1 1 0 0 1 1 1V21l-3-2-2 2-2-2-2 2-3-2V3.6a1 1 0 0 1 1-1z" />
      <path d="M9 7.2h6" />
      <path d="M9 11h6" />
      <path d="M9 14.8h3.5" />
    </>
  ),
  "rotate-ccw": (
    <>
      <path d="M3.6 12a8.4 8.4 0 1 0 2.6-6.1" />
      <path d="M3 4.6V10h5.4" />
    </>
  ),
  tag: (
    <>
      <path d="M20.6 13.3l-7.3 7.3a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4.6A1.6 1.6 0 0 1 4.6 3H12a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.5z" />
      <circle cx="7.6" cy="7.6" r="1.3" />
    </>
  ),
  building: (
    <>
      <path d="M3 21h18" />
      <path d="M5.5 21V5.6A1.6 1.6 0 0 1 7.1 4h6.3a1.6 1.6 0 0 1 1.6 1.6V21" />
      <path d="M15 10.5h3.4A1.6 1.6 0 0 1 20 12.1V21" />
      <path d="M8.5 8h3.5" />
      <path d="M8.5 12h3.5" />
      <path d="M8.5 16h3.5" />
    </>
  ),
  "id-badge": (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <circle cx="12" cy="10" r="2.6" />
      <path d="M8.3 17.6a3.8 3.8 0 0 1 7.4 0" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8.6a6 6 0 1 0-12 0c0 6.4-2.4 8.4-2.4 8.4h16.8S18 15 18 8.6z" />
      <path d="M13.7 20.5a2 2 0 0 1-3.4 0" />
    </>
  ),
  qr: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.2" />
      <rect x="14" y="3" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="7" height="7" rx="1.2" />
      <path d="M14 14h3v3h-3z" />
      <path d="M20.5 14v.01" />
      <path d="M20.5 17.5v3.5" />
      <path d="M17.5 20.5h-3" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4.2" width="14" height="16.8" rx="2" />
      <path d="M9.2 4.2V3.2h5.6v1" />
      <path d="M8.6 9h6.8" />
      <path d="M8.6 13h6.8" />
      <path d="M8.6 17h4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16.5V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M4 20h16" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v12.5" />
      <path d="M7 11.5l5 5 5-5" />
      <path d="M4 20h16" />
    </>
  ),
  sliders: (
    <>
      <path d="M3.5 7.5h9.5" />
      <path d="M17.5 7.5h3" />
      <circle cx="15" cy="7.5" r="2.2" />
      <path d="M3.5 16.5h4" />
      <path d="M12 16.5h8.5" />
      <circle cx="9.5" cy="16.5" r="2.2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 21a9 9 0 1 1 0-18c4.6 0 8 3 8 6.4 0 2.2-1.8 3.6-4 3.6h-1.4a1.8 1.8 0 0 0-1.3 3.05A1.8 1.8 0 0 1 12 21z" />
      <circle cx="8.4" cy="9.4" r="1.1" />
      <circle cx="12" cy="7.4" r="1.1" />
      <circle cx="15.6" cy="9.4" r="1.1" />
    </>
  ),
  // Phase 58 — printers (printer-stack), deals/combos (layers), gift cards (gift-card),
  // branch pricing (price-tags). Alerts ke liye pehle se maujood `alert-triangle`.
  "printer-stack": (
    <>
      <path d="M7 3.5h10v4H7z" />
      <path d="M4.5 7.5h15a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H18v-4H6v4H4.5A1.5 1.5 0 0 1 3 15V9a1.5 1.5 0 0 1 1.5-1.5z" />
      <path d="M6 12.5h12V20H6z" />
      <path d="M8.5 15.5h7M8.5 17.5h4" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.5 8.5 4.2L12 11.9 3.5 7.7z" />
      <path d="m3.5 12.2 8.5 4.2 8.5-4.2" />
      <path d="m3.5 16.6 8.5 4.2 8.5-4.2" />
    </>
  ),
  "gift-card": (
    <>
      <path d="M3 8.5h18v4.2H3z" />
      <path d="M4.5 12.7h15V20h-15z" />
      <path d="M12 8.5V20" />
      <path d="M12 8.5C10.4 5 7.2 4.4 6.4 6s1.8 2.5 5.6 2.5c3.8 0 6.4-.9 5.6-2.5s-4-1-5.6 2.5z" />
    </>
  ),
  "price-tags": (
    <>
      <path d="M11.3 3.2H20v8.7l-8.4 8.4a1.6 1.6 0 0 1-2.3 0l-6.4-6.4a1.6 1.6 0 0 1 0-2.3z" />
      <path d="M16.2 7.8h.01" />
      <path d="m8.6 11.2 4.2 4.2" />
    </>
  ),
  "alert-triangle": (
    <>
      <path d="M10.3 4 2.7 17.1a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z" />
      <path d="M12 9.2v3.9" />
      <path d="M12 16.6h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.2" />
      <path d="M12 7.8h.01" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  truck: (
    <>
      <path d="M3 7h10v9H3z" />
      <path d="M13 10h4l3.5 3.5V16H13z" />
      <circle cx="7" cy="18" r="1.8" />
      <circle cx="17" cy="18" r="1.8" />
    </>
  ),
  "check-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.4 12.4l2.6 2.6 4.6-5.2" />
    </>
  ),
  "plus-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8.2v7.6" />
      <path d="M8.2 12h7.6" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
  flame: (
    <path d="M12 21.5c3.9 0 6.8-2.6 6.8-6.2 0-3.9-2.5-6-4-8.3-.5 1.7-1.6 2.7-2.4 3.1-.3-1.4-.9-3.2-2.3-5-1.6 2.3-4.9 4.8-4.9 10.2 0 3.6 2.9 6.2 6.8 6.2z" />
  ),
  menu: (
    <>
      <path d="M3.5 6.5h17" />
      <path d="M3.5 12h17" />
      <path d="M3.5 17.5h17" />
    </>
  ),
  "log-out": (
    <>
      <path d="M15 4.5h3.5A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5H15" />
      <path d="M10 8l-4 4 4 4" />
      <path d="M6 12h9" />
    </>
  ),
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3 4.6V10h5.4" />
      <path d="M12 7.8V12l3 1.8" />
    </>
  ),
  "chevron-right": <path d="M9.5 6l6 6-6 6" />,
  "arrow-up": (
    <>
      <path d="M12 19V5" />
      <path d="M6 11l6-6 6 6" />
    </>
  ),
  "arrow-down": (
    <>
      <path d="M12 5v14" />
      <path d="M6 13l6 6 6-6" />
    </>
  ),
  x: (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3.2 9.2h17.6" />
      <path d="M3.2 14.8h17.6" />
      <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z" />
    </>
  ),
  // Phase 45.2 — recurring (ghoomta hua teer) aur credit note (kami wali parchii)
  repeat: (
    <>
      <path d="M4 9V7a3 3 0 0 1 3-3h11" />
      <path d="m15 1.5 3 2.5-3 2.5" />
      <path d="M20 15v2a3 3 0 0 1-3 3H6" />
      <path d="m9 22.5-3-2.5 3-2.5" />
    </>
  ),
  "file-check": (
    <>
      <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
      <path d="M14 2.5v5h5" />
      <path d="m9 15 2 2 4-4" />
    </>
  ),
  "file-minus": (
    <>
      <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
      <path d="M14 2.5v5h5" />
      <path d="M9 14h6" />
    </>
  ),
  check: <path d="M20 6.6 9.6 17 4 11.4" />,
  // Phase 60 — wastage (kachra)
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
};

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  className = "size-4",
  strokeWidth = 1.7,
  ...rest
}: { name: IconName; className?: string; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  const path = PATHS[name];
  if (!path) return null;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`inline-block shrink-0 ${className}`}
      {...rest}
    >
      {path}
    </svg>
  );
}

export function iconExists(name: string): name is IconName {
  return name in PATHS;
}

"use client";

import { useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";

/**
 * Phase 20 — internet gaya ya wapas aaya, wo saaf dikhayein.
 *
 * Offline hone par bhi POS chalta rehta hai (order IndexedDB queue mein jata hai),
 * is liye banner darane wali cheez nahi — sirf itna keh deta hai ke orders
 * mahfooz hain aur khud chale jayenge.
 */
export function OfflineBanner() {
  const tr = useTr();
  const [offline, setOffline] = useState(false);
  const [justBack, setJustBack] = useState(false);

  useEffect(() => {
    const goOffline = () => {
      setOffline(true);
      setJustBack(false);
    };
    const goOnline = () => {
      setOffline(false);
      setJustBack(true);
      window.setTimeout(() => setJustBack(false), 3000);
    };

    setOffline(typeof navigator !== "undefined" && !navigator.onLine);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  if (!offline && !justBack) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`sticky top-0 z-50 flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium ${
        offline ? "bg-muted text-foreground" : "bg-emerald-50 text-emerald-900"
      }`}
    >
      <Icon name={offline ? "alert-triangle" : "check-circle"} className="size-3.5" />
      {offline ? tr("You are offline — orders are saved and will sync") : tr("Back online")}
    </div>
  );
}

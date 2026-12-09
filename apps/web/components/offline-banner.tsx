"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";
import { offlineCounts } from "@/lib/offline/enqueue";
import { readQueue } from "@/lib/offline/store";
import { waiterQueueSummary } from "@/lib/pos/waiter-offline";

/**
 * Phase 20 — internet gaya ya wapas aaya, wo saaf dikhayein.
 * Phase 56 — ab banner **kaam ki ginti** bhi batata hai: kitne order, payment aur
 * print queue mein hain, aur offline centre ka link deta hai.
 *
 * Offline hone par bhi POS chalta rehta hai, is liye banner darane wali cheez nahi.
 */
export function OfflineBanner() {
  const tr = useTr();
  const [offline, setOffline] = useState(false);
  const [justBack, setJustBack] = useState(false);
  const [counts, setCounts] = useState({ orders: 0, ops: 0, prints: 0 });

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

    const sync = async () => {
      try {
        const [queue, extra] = await Promise.all([readQueue(), offlineCounts()]);
        setCounts({
          orders: waiterQueueSummary(queue, Date.now()).pending,
          ops: extra.ops,
          prints: extra.prints,
        });
      } catch {
        /* IndexedDB band ho to banner chalta rahe */
      }
    };

    void sync();
    const timer = window.setInterval(sync, 10_000);

    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
      window.clearInterval(timer);
    };
  }, []);

  const pending = counts.orders + counts.ops + counts.prints;

  if (!offline && !justBack && pending === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`sticky top-0 z-50 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium ${
        offline ? "bg-muted text-foreground" : "bg-card text-foreground border-b border-border"
      }`}
    >
      <Icon name={offline ? "alert-triangle" : "check-circle"} className="size-3.5" />
      {offline
        ? tr("You are offline — orders are saved and will sync")
        : justBack
          ? tr("Back online")
          : tr("Queue bhejne baqi hai")}
      {pending > 0 ? (
        <span className="text-muted-foreground">
          · {tr("Orders")}: {counts.orders} · {tr("Payments")}: {counts.ops} · {tr("Prints")}: {counts.prints}
        </span>
      ) : null}
      {pending > 0 ? (
        <Link href="/pos/offline" className="underline underline-offset-2">
          {tr("Offline centre")}
        </Link>
      ) : null}
    </div>
  );
}

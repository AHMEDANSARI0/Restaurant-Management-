"use client";

import { useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { nextUpdateState, promptDecision, type UpdateState } from "@/lib/offline/sw-update";
import { offlineCounts } from "@/lib/offline/enqueue";

/**
 * Phase 56 — nayi version ka prompt.
 *
 * Service worker nayi build cache kar leta hai; reload ke baghair wo lagti nahi.
 * Magar **offline din ke beech reload nahi karna**: jab tak queue mein kaam hai ya
 * net nahi hai, button band rehta hai aur wajah likhi hoti hai.
 */
export function SwUpdatePrompt() {
  const tr = useTr();
  const [state, setState] = useState<UpdateState>("idle");
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    let registration: ServiceWorkerRegistration | null = null;

    const sync = async () => {
      const counts = await offlineCounts().catch(() => ({ ops: 0, prints: 0 }));
      setPending(counts.ops);
      setOnline(navigator.onLine !== false);
    };

    void sync();
    const timer = window.setInterval(sync, 15_000);

    navigator.serviceWorker.getRegistration().then((registered) => {
      registration = registered ?? null;
      if (registration?.waiting) setState((prev) => nextUpdateState(prev, "found"));
    });

    const onUpdateFound = () => {
      const installing = registration?.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          setState((prev) => nextUpdateState(prev, "found"));
        }
      });
    };

    const onControllerChange = () => setState((prev) => nextUpdateState(prev, "controllerchange"));

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker.ready.then((registered) => {
      registration = registered;
      registered.addEventListener("updatefound", onUpdateFound);
      if (registered.waiting) setState((prev) => nextUpdateState(prev, "found"));
    });

    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      window.clearInterval(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const decision = promptDecision({ state, online, pendingOps: pending });
  if (!decision.show) return null;

  const apply = () => {
    setState((prev) => nextUpdateState(prev, "apply"));
    navigator.serviceWorker.getRegistration().then((registered) => {
      registered?.waiting?.postMessage("SKIP_WAITING");
      window.setTimeout(() => window.location.reload(), 300);
    });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-2 border-t border-border bg-card px-3 py-2 text-xs"
    >
      <span>{tr("Naya version tayyar hai")}</span>
      {decision.blocked ? (
        <span className="text-muted-foreground">
          {decision.reason === "offline"
            ? tr("Pehle internet chahiye — abhi reload nahi karenge")
            : tr("Pehle queue bhejein — phir reload karein")}
        </span>
      ) : null}
      <Button size="sm" className="min-h-[36px]" onClick={apply} disabled={decision.blocked}>
        {tr("Reload karein")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="min-h-[36px]"
        onClick={() => setState((prev) => nextUpdateState(prev, "dismiss"))}
      >
        {tr("Baad mein")}
      </Button>
    </div>
  );
}

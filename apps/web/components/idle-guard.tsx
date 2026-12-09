"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { idleState, secondsUntilLock, type IdleState } from "@/lib/auth/idle";

/**
 * Phase 57 — idle auto-lock (poori app par ek hi jagah).
 *
 * Pehle `isIdleExpired` likha hua tha magar koi call hi nahi karta tha: POS din
 * bhar khula rehta aur agla banda pichle ke naam par bikri kar sakta tha.
 *
 * Yeh component:
 *   1. `touch` API se aakhri activity server par bhejta hai (30s se zyada par hi).
 *   2. 60 second pehle warning deta hai ("PIN maang lo").
 *   3. Timeout par `/lock?next=...` par bhejta hai — screen lock ho jati hai.
 *
 * Sirf POS/KDS/admin chalne wale raste par chalta hai; login/pin/lock pages par
 * kuch nahi karta (warna lock screen khud lock ho jati).
 */

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
const SKIP_PREFIXES = ["/login", "/pin", "/lock", "/t/", "/m/", "/site", "/api"];

type TouchResponse = { remainingMs: number; error?: string; redirect?: string };

export function IdleGuard({ idleMinutes = 15 }: { idleMinutes?: number }) {
  const tr = useTr();
  const router = useRouter();
  const pathname = usePathname();

  const [state, setState] = useState<IdleState>("fresh");
  const [minutes, setMinutes] = useState(idleMinutes);
  const [seconds, setSeconds] = useState(idleMinutes * 60);

  const lastLocalActivity = useRef<number>(Date.now());
  const lastTouchSent = useRef<number>(0);
  const deadline = useRef<number>(Date.now() + idleMinutes * 60_000);

  const skip =
    !pathname || SKIP_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));

  const sendTouch = useCallback(async () => {
    const now = Date.now();
    if (now - lastTouchSent.current < 30_000) return;
    lastTouchSent.current = now;

    try {
      const response = await fetch("/api/auth/touch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });

      if (response.status === 401) {
        router.replace(`/lock?next=${encodeURIComponent(pathname)}`);
        return;
      }

      const data = (await response.json()) as TouchResponse;
      if (typeof data.remainingMs === "number") {
        deadline.current = Date.now() + data.remainingMs;
      }
    } catch {
      // offline: local timer hi chalta rahe, sync wapas aane par ho jayega
    }
  }, [pathname, router]);

  useEffect(() => {
    if (skip) return;

    const onActivity = () => {
      lastLocalActivity.current = Date.now();
      void sendTouch();
    };

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
    };
  }, [sendTouch, skip]);

  // Server hi asli timeout janta hai (tenant setting) — ek dafa pooch lein.
  useEffect(() => {
    if (skip) return;

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/auth/touch", { method: "GET" });
        if (!response.ok) return;
        const data = (await response.json()) as { idleMinutes?: number; remainingMs?: number };
        if (cancelled) return;
        if (typeof data.idleMinutes === "number" && data.idleMinutes > 0) {
          setMinutes(data.idleMinutes);
        }
        if (typeof data.remainingMs === "number") {
          deadline.current = Date.now() + data.remainingMs;
        }
      } catch {
        // offline — default timeout hi theek hai
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [skip]);

  useEffect(() => {
    if (skip) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      const next = idleState({
        lastActivity: lastLocalActivity.current,
        now,
        idleMinutes: minutes,
      });

      setState(next);
      setSeconds(secondsUntilLock({ lastActivity: lastLocalActivity.current, now, idleMinutes: minutes }));

      if (next === "locked") {
        window.clearInterval(timer);
        router.replace(`/lock?next=${encodeURIComponent(pathname)}&reason=idle`);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [minutes, pathname, router, skip]);

  if (skip || state === "fresh") return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900"
    >
      {tr("Screen locks in {seconds}s — tap to stay signed in.", { seconds })}
    </div>
  );
}

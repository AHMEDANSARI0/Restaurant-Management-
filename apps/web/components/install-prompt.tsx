"use client";

import { useEffect, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "resto-install-dismissed";

/**
 * Phase 20 — "Install app" ka chhota prompt.
 *
 * Sirf tab dikhta hai jab browser install offer kare (Chrome/Edge Android) aur
 * app pehle se install/standalone na ho. "Not now" dabane par hamesha ke liye
 * chup ho jata hai (localStorage) — baar baar tang nahi karta.
 */
export function InstallPrompt() {
  const tr = useTr();
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(display-mode: standalone)").matches) return;
    if (window.localStorage.getItem(DISMISS_KEY) === "1") return;

    const onPrompt = (raw: Event) => {
      raw.preventDefault();
      setEvent(raw as InstallEvent);
      setHidden(false);
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // storage band ho to bhi prompt chhup jaye
    }
    setHidden(true);
  }

  if (hidden || !event) return null;

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-lg sm:inset-x-auto sm:end-3 sm:max-w-sm">
      <Icon name="download" className="size-4 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{tr("Install app")}</p>
        <p className="text-xs text-muted-foreground">{tr("Add to your home screen — one tap to open")}</p>
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="min-h-[36px] rounded-md border px-3 text-xs text-muted-foreground"
      >
        {tr("Not now")}
      </button>
      <button
        type="button"
        onClick={() => {
          void event.prompt();
          void event.userChoice.finally(() => setHidden(true));
        }}
        className="min-h-[36px] rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
      >
        {tr("Install app")}
      </button>
    </div>
  );
}

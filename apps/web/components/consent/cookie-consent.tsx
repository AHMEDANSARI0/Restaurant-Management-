"use client";

import { useEffect, useState } from "react";
import {
  CONSENT_COOKIE,
  acceptAll,
  consentCookieAttributes,
  necessaryOnly,
  parseConsent,
  serializeConsent,
  type ConsentState,
} from "@/lib/consent/consent";

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const found = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : null;
}

export function CookieConsent({ labels }: { labels: { title: string; body: string; accept: string; necessary: string } }) {
  const [state, setState] = useState<ConsentState | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setState(parseConsent(readCookie(CONSENT_COOKIE)));
    setReady(true);
  }, []);

  if (!ready) return null;
  if (state) return null;

  function save(next: ConsentState) {
    document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(serializeConsent(next))}; ${consentCookieAttributes()}`;
    setState(next);
  }

  return (
    <div
      role="dialog"
      aria-label={labels.title}
      className="fixed inset-x-0 bottom-0 z-50 border-t bg-card p-4 text-card-foreground shadow-lg"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex-1">
          <p className="text-sm font-medium">{labels.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{labels.body}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => save(necessaryOnly())}
            className="min-h-[44px] rounded-md border px-4 text-sm"
          >
            {labels.necessary}
          </button>
          <button
            type="button"
            onClick={() => save(acceptAll())}
            className="min-h-[44px] rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {labels.accept}
          </button>
        </div>
      </div>
    </div>
  );
}

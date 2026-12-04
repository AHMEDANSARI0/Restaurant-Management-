"use client";

import { useEffect, useState } from "react";
import { CONSENT_COOKIE, consentAllows, parseConsent, validPixelId } from "@/lib/consent/consent";

type Props = {
  analyticsId: string | null;
  marketingId: string | null;
  nonce?: string;
};

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const found = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : null;
}

function inject(src: string, nonce?: string): void {
  if (document.querySelector(`script[data-rs-analytics="${src}"]`)) return;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.dataset.rsAnalytics = src;
  if (nonce) script.nonce = nonce;
  document.head.appendChild(script);
}

export function AnalyticsLoader({ analyticsId, marketingId, nonce }: Props) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const consent = parseConsent(readCookie(CONSENT_COOKIE));

    const analytics = validPixelId(analyticsId);
    if (analytics && consentAllows(consent, "analytics")) {
      inject(`/api/public/analytics/${encodeURIComponent(analytics)}.js`, nonce);
    }

    const marketing = validPixelId(marketingId);
    if (marketing && consentAllows(consent, "marketing")) {
      inject(`/api/public/pixel/${encodeURIComponent(marketing)}.js`, nonce);
    }
  }, [ready, analyticsId, marketingId, nonce]);

  return null;
}

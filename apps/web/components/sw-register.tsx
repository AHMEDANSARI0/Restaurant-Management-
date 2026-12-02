"use client";

import { useEffect } from "react";

const UPDATE_INTERVAL_MS = 30 * 60 * 1000;

export function SwRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    let registration: ServiceWorkerRegistration | null = null;
    let lastCheck = Date.now();

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registered) => {
        registration = registered;
      })
      .catch(() => {
        // SW registration failed — app still works online.
      });

    // Phase 20: nayi version aayi ho to chup-chaap utha lein (app band kiye baghair).
    const checkForUpdate = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < UPDATE_INTERVAL_MS) return;
      lastCheck = Date.now();
      void registration?.update();
    };

    document.addEventListener("visibilitychange", checkForUpdate);
    return () => document.removeEventListener("visibilitychange", checkForUpdate);
  }, []);

  return null;
}

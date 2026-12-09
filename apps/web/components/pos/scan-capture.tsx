"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTr } from "@/lib/i18n/client";
import {
  EMPTY_SCANNER,
  feedScannerKey,
  looksLikeScan,
  matchScannedItem,
  shortcutFor,
  shortcutsEnabled,
  type ScannerState,
} from "@/lib/pos/scanner";

/**
 * Phase 58 — barcode scanner + keyboard-first mode.
 *
 * Barcode scanner ek keyboard hai jo tez type karta hai. Yahan global keydown
 * suna jata hai: tez keys buffer mein jati hain, Enter par item cart mein.
 * Search box mein type karte waqt kuch nahi hota (`shortcutsEnabled`).
 *
 * Keyboard-first: F2 naya order, F3 search, F4 payment, Esc band, F9 print.
 */

export type ScanItem = { id: string; sku: string | null; name: string };

export function ScanCapture({
  items,
  onPick,
  onShortcut,
  enabled = true,
}: {
  items: ScanItem[];
  onPick: (item: ScanItem, code: string) => void;
  onShortcut?: (shortcut: NonNullable<ReturnType<typeof shortcutFor>>) => void;
  enabled?: boolean;
}) {
  const tr = useTr();
  const [state, setState] = useState<ScannerState>(EMPTY_SCANNER);
  const [message, setMessage] = useState<string | null>(null);
  const stateRef = useRef(state);
  const itemsRef = useRef(items);

  stateRef.current = state;
  itemsRef.current = items;

  const handleKey = useCallback(
    (event: KeyboardEvent) => {
      const shortcut = shortcutFor(event.key);
      if (shortcut && shortcutsEnabled(event.target as HTMLElement | null)) {
        // Esc sirf tab jab koi sheet khuli ho — warna browser ke liye chhor dein.
        if (shortcut === "close" && !onShortcut) return;
        event.preventDefault();
        onShortcut?.(shortcut);
        return;
      }

      if (!shortcutsEnabled(event.target as HTMLElement | null)) return;

      const step = feedScannerKey(stateRef.current, event.key, Date.now());
      setState(step.state);

      if (step.kind === "scanned") {
        const item = matchScannedItem(itemsRef.current, step.code);
        if (item) {
          onPick(item, step.code);
          setMessage(`${tr("Scanned")}: ${item.name}`);
        } else {
          setMessage(`${tr("No item for this barcode")}: ${step.code}`);
        }
      }
    },
    [onPick, onShortcut, tr],
  );

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [enabled, handleKey]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
      <span className={`rounded-full border px-2 py-0.5 ${looksLikeScan(state) ? "border-primary" : "text-muted-foreground"}`}>
        {looksLikeScan(state) ? `${tr("Reading")}: ${state.buffer}` : tr("Scanner ready — barcode scan karein")}
      </span>
      {message && <span className="text-muted-foreground">{message}</span>}
      <span className="text-muted-foreground">
        F2 naya · F3 search · F4 payment · F9 receipt · Esc band
      </span>
    </div>
  );
}

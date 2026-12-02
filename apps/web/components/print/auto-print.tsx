"use client";

import { useEffect } from "react";

export function AutoPrint({ enabled = true }: { enabled?: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  return (
    <div className="no-print flex gap-2 p-3">
      <button
        type="button"
        onClick={() => window.print()}
        className="min-h-[44px] rounded-md bg-primary px-4 text-sm text-primary-foreground"
      >
        Print
      </button>
      <button
        type="button"
        onClick={() => window.close()}
        className="min-h-[44px] rounded-md border px-4 text-sm"
      >
        Close
      </button>
    </div>
  );
}

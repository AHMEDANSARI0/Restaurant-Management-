"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftLine } from "@/lib/pos/draft-state";

/**
 * POS terminal aur server draft ke darmiyan sync.
 *
 * - Pehle tap par draft server par banti hai (POST /api/pos/drafts).
 * - Har change debounce ke sath PATCH hoti hai, `expectedVersion` ke sath — server version badal chuka ho
 *   to 409 aata hai aur hum **chupchap overwrite nahi** karte: user ko conflict dikhate hain.
 * - Network fail ho to local cart waise hi rehta hai (IndexedDB queue pehle se mojood hai).
 */

export type SyncState = {
  draftId: string | null;
  rowVersion: number;
  saving: boolean;
  conflict: { localVersion: number; serverVersion: number } | null;
  lastSavedAt: string | null;
  error: string | null;
};

const DEVICE_KEY = "pos.deviceId";
const DEBOUNCE_MS = 800;

export function deviceId(): string {
  if (typeof window === "undefined") return "server";
  const existing = window.localStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const fresh =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `dev-${Math.random().toString(36).slice(2, 10)}`;
  window.localStorage.setItem(DEVICE_KEY, fresh);
  return fresh;
}

export function useDraftSync(input: {
  orderType: "dine_in" | "takeaway" | "delivery" | "pickup";
  tableId?: string | null;
  tableLabel?: string | null;
  isTraining?: boolean;
}) {
  const [state, setState] = useState<SyncState>({
    draftId: null,
    rowVersion: 0,
    saving: false,
    conflict: null,
    lastSavedAt: null,
    error: null,
  });

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<{ lines: DraftLine[] } | null>(null);
  const versionRef = useRef(0);
  const draftRef = useRef<string | null>(null);
  const busy = useRef(false);

  const ensureDraft = useCallback(async (): Promise<string | null> => {
    if (draftRef.current) return draftRef.current;
    try {
      const response = await fetch("/api/pos/drafts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: deviceId(),
          orderType: input.orderType,
          tableId: input.tableId ?? null,
          tableLabel: input.tableLabel ?? null,
          isTraining: input.isTraining ?? false,
        }),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { id: string; rowVersion: number };
      draftRef.current = body.id;
      versionRef.current = body.rowVersion;
      setState((prev) => ({ ...prev, draftId: body.id, rowVersion: body.rowVersion }));
      return body.id;
    } catch {
      return null;
    }
  }, [input.orderType, input.tableId, input.tableLabel, input.isTraining]);

  const flush = useCallback(async () => {
    if (busy.current || !queue.current) return;
    const draftId = draftRef.current ?? (await ensureDraft());
    if (!draftId) return;

    busy.current = true;
    setState((prev) => ({ ...prev, saving: true, error: null }));
    const payload = queue.current;
    queue.current = null;

    try {
      const response = await fetch(`/api/pos/drafts/${draftId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: versionRef.current, lines: payload.lines }),
      });

      if (response.status === 409) {
        const body = (await response.json()) as { serverVersion: number };
        setState((prev) => ({
          ...prev,
          saving: false,
          conflict: { localVersion: versionRef.current, serverVersion: body.serverVersion },
        }));
        return;
      }

      if (!response.ok) {
        setState((prev) => ({ ...prev, saving: false, error: "draft_save_failed" }));
        return;
      }

      const body = (await response.json()) as { rowVersion: number };
      versionRef.current = body.rowVersion;
      setState((prev) => ({
        ...prev,
        saving: false,
        rowVersion: body.rowVersion,
        lastSavedAt: new Date().toISOString(),
        conflict: null,
      }));
    } catch {
      setState((prev) => ({ ...prev, saving: false, error: "offline" }));
    } finally {
      busy.current = false;
    }
  }, [ensureDraft]);

  const save = useCallback(
    (lines: DraftLine[]) => {
      queue.current = { lines };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void flush();
      }, DEBOUNCE_MS);
    },
    [flush],
  );

  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    queue.current = null;
    draftRef.current = null;
    versionRef.current = 0;
    setState({ draftId: null, rowVersion: 0, saving: false, conflict: null, lastSavedAt: null, error: null });
  }, []);

  const refresh = useCallback(async () => {
    const draftId = draftRef.current;
    if (!draftId) return;
    try {
      const response = await fetch(`/api/pos/drafts/${draftId}`, { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { draft: { rowVersion: number } };
      versionRef.current = body.draft.rowVersion;
      setState((prev) => ({ ...prev, rowVersion: body.draft.rowVersion, conflict: null }));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return { state, save, ensureDraft, reset, refresh };
}

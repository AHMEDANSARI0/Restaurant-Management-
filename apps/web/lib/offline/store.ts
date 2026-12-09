"use client";

import type { QueuedOrder } from "./queue-core";
import type { OfflineOp } from "./op";
import type { MirrorSnapshot } from "./draft-mirror";
import type { DeviceLock } from "./device-lock";
import type { PrintJob } from "@/lib/print/queue-core";

/**
 * Phase 56 — IndexedDB store (v2).
 *
 * v1: order queue + menu cache.
 * v2: + drafts mirror, offline outbox (ops), print queue, device lock.
 *
 * Sab kuch device par rehta hai (kisi bhi server par nahi) — offline din ke baad
 * bhi wahi data wapas milta hai. `openDb` har baar naye version par upgrade
 * karta hai, is liye purane devices ka data zaya nahi hota.
 */

const DB_NAME = "restaurant-pos";
const DB_VERSION = 2;
const QUEUE_STORE = "order-queue";
const MENU_STORE = "menu-cache";
const DRAFT_STORE = "drafts";
const OP_STORE = "ops";
const PRINT_STORE = "print-queue";
const LOCK_STORE = "device-locks";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: "clientOrderId" });
      }
      if (!db.objectStoreNames.contains(MENU_STORE)) {
        db.createObjectStore(MENU_STORE, { keyPath: "tenantId" });
      }
      // Phase 56
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(OP_STORE)) {
        db.createObjectStore(OP_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PRINT_STORE)) {
        db.createObjectStore(PRINT_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(LOCK_STORE)) {
        db.createObjectStore(LOCK_STORE, { keyPath: "draftId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("failed to open IndexedDB"));
  });
}

async function withStore<T>(
  store: string,
  mode: IDBTransactionMode,
  run: (objectStore: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = run(tx.objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("indexeddb request failed"));
    });
  } finally {
    db.close();
  }
}

export async function readQueue(): Promise<QueuedOrder[]> {
  const rows = await withStore<QueuedOrder[]>(QUEUE_STORE, "readonly", (store) => store.getAll());
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function writeQueuedOrder(order: QueuedOrder): Promise<void> {
  await withStore(QUEUE_STORE, "readwrite", (store) => store.put(order));
}

export async function deleteQueuedOrder(clientOrderId: string): Promise<void> {
  await withStore(QUEUE_STORE, "readwrite", (store) => store.delete(clientOrderId));
}

export type CachedMenu = {
  tenantId: string;
  version: number;
  cachedAt: number;
  payload: string;
};

export async function readCachedMenu(tenantId: string): Promise<CachedMenu | null> {
  const row = await withStore<CachedMenu | undefined>(MENU_STORE, "readonly", (store) =>
    store.get(tenantId),
  );
  return row ?? null;
}

export async function writeCachedMenu(menu: CachedMenu): Promise<void> {
  await withStore(MENU_STORE, "readwrite", (store) => store.put(menu));
}

// ---------- Phase 56: draft mirror ----------

export async function readDraftMirror(key: string): Promise<MirrorSnapshot | null> {
  const row = await withStore<(MirrorSnapshot & { key: string }) | undefined>(
    DRAFT_STORE,
    "readonly",
    (store) => store.get(key),
  );
  if (!row) return null;
  const { key: _key, ...snapshot } = row;
  return snapshot;
}

export async function writeDraftMirror(key: string, snapshot: MirrorSnapshot): Promise<void> {
  await withStore(DRAFT_STORE, "readwrite", (store) => store.put({ ...snapshot, key }));
}

export async function clearDraftMirror(key: string): Promise<void> {
  await withStore(DRAFT_STORE, "readwrite", (store) => store.delete(key));
}

// ---------- Phase 56: offline outbox ----------

export async function readOps(): Promise<OfflineOp[]> {
  const rows = await withStore<OfflineOp[]>(OP_STORE, "readonly", (store) => store.getAll());
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function writeOp(op: OfflineOp): Promise<void> {
  await withStore(OP_STORE, "readwrite", (store) => store.put(op));
}

export async function writeOps(ops: readonly OfflineOp[]): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OP_STORE, "readwrite");
      const store = tx.objectStore(OP_STORE);
      for (const op of ops) store.put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("ops write failed"));
    });
  } finally {
    db.close();
  }
}

export async function deleteOp(id: string): Promise<void> {
  await withStore(OP_STORE, "readwrite", (store) => store.delete(id));
}

// ---------- Phase 56: print queue ----------

export async function readPrintQueue(): Promise<PrintJob[]> {
  const rows = await withStore<PrintJob[]>(PRINT_STORE, "readonly", (store) => store.getAll());
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function writePrintJob(job: PrintJob): Promise<void> {
  await withStore(PRINT_STORE, "readwrite", (store) => store.put(job));
}

export async function deletePrintJob(id: string): Promise<void> {
  await withStore(PRINT_STORE, "readwrite", (store) => store.delete(id));
}

// ---------- Phase 56: device lock ----------

export async function readDeviceLock(draftId: string): Promise<DeviceLock | null> {
  const row = await withStore<DeviceLock | undefined>(LOCK_STORE, "readonly", (store) =>
    store.get(draftId),
  );
  return row ?? null;
}

export async function writeDeviceLock(lock: DeviceLock): Promise<void> {
  await withStore(LOCK_STORE, "readwrite", (store) => store.put(lock));
}

export async function clearDeviceLock(draftId: string): Promise<void> {
  await withStore(LOCK_STORE, "readwrite", (store) => store.delete(draftId));
}

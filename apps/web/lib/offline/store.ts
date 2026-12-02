"use client";

import type { QueuedOrder } from "./queue-core";

const DB_NAME = "restaurant-pos";
const DB_VERSION = 1;
const QUEUE_STORE = "order-queue";
const MENU_STORE = "menu-cache";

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

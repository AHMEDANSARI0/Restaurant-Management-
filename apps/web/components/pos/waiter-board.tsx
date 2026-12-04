"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { PosMenu } from "@/lib/pos/menu";
import {
  addItem,
  buildOrderBody,
  cartSummary,
  changeQuantity,
  filterMenu,
  itemLabel,
  sortTables,
  splitTables,
  tableTone,
  type WaiterLine,
  type WaiterModifier,
  type WaiterTable,
} from "@/lib/pos/waiter";
import { COURSE_CHOICES } from "@/lib/pos/courses";
import type { ClaimRow } from "@/lib/claims/claims";
import { methodLabelKey, waitingLabel } from "@/lib/claims/claims";
import type { PosMenuItem } from "@/lib/pos/menu";
import {
  createQueuedOrder,
  dueOrders,
  markFailed,
} from "@/lib/offline/queue-core";
import { deleteQueuedOrder, readQueue, writeQueuedOrder } from "@/lib/offline/store";
import { queueBadge, waiterQueueSummary, type QueueSummary } from "@/lib/pos/waiter-offline";
import {
  defaultSelection,
  groupsForItem,
  lineTotalMinor,
  needsModifierSheet,
  selectionToModifiers,
  validateSelection,
} from "@/lib/pos/waiter";

/**
 * Phase 27 — waiter ka phone view.
 *
 * Bara POS (pos-terminal) cashier ke liye hai: menu, modifiers, discount, payment.
 * Waiter ko sirf itna chahiye — mez chuno, item tap karo, kitchen bhejo.
 * Is liye yahan har cheez bari (44–56 px), ek haath se chalti hai, aur
 * owner wale screens (dashboard wagaira) ka koi rasta nahi.
 */

type RunningOrder = {
  id: string;
  orderNumber: number;
  status: string;
  totalMinor: number;
  dueMinor: number;
  createdAt: string;
};

type TableBillResponse = {
  table: { id: string; code: string; label: string; seats: number };
  orders: RunningOrder[];
  totals: { totalMinor: number; paidMinor: number; dueMinor: number };
};

type PendingConfirmation = {
  orderId: string;
  orderNumber: number;
  tableCode: string;
  totalMinor: number;
  reason: string;
};

type ServiceRequest = { id: string; tableCode: string; kind: string; label: string };

type Props = {
  tables: WaiterTable[];
  confirmations: PendingConfirmation[];
  serviceRequests: ServiceRequest[];
  menu: PosMenu;
  tenantId: string;
  locale: string;
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
};

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  sent_to_kitchen: "In kitchen",
  ready: "Ready",
  served: "Served",
};

export function WaiterBoard({
  tables,
  confirmations,
  serviceRequests,
  menu,
  tenantId,
  locale,
  currencyCode,
  currencySymbol,
  currencyExponent,
  displayDecimals,
}: Props) {
  const tr = useTr();
  const router = useRouter();

  const money = useMemo(() => {
    const base = CURRENCIES[(currencyCode as CurrencyCode) in CURRENCIES ? (currencyCode as CurrencyCode) : "PKR"];
    const currency = { ...base, exponent: currencyExponent, symbol: currencySymbol };
    return (minor: number) => formatMoney(minor, { currency, displayDecimals, locale: "en-PK" });
  }, [currencyCode, currencyExponent, currencySymbol, displayDecimals]);

  const [board, setBoard] = useState<WaiterTable[]>(() => sortTables(tables));
  const [selected, setSelected] = useState<WaiterTable | null>(null);
  const [lines, setLines] = useState<WaiterLine[]>([]);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  /** Phase 30 — naye items kis course mein jayen. */
  const [course, setCourse] = useState(1);
  /** Phase 31 — modifier chunne wali screen. */
  const [modifierItem, setModifierItem] = useState<PosMenuItem | null>(null);
  const [modifierSelection, setModifierSelection] = useState<Record<string, string[]>>({});
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [bill, setBill] = useState<TableBillResponse | null>(null);
  const [billLoading, setBillLoading] = useState(false);
  /** Phase 45.1 — customer ki "main ne pay kar diya" dawain. */
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [branchClaims, setBranchClaims] = useState<ClaimRow[]>([]);
  const [claimBusy, setClaimBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  /** Phase 32 — offline queue (net jaye to order zaya na ho). */
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueueSummary>({ pending: 0, ready: 0, failed: 0, nextRetryMs: 0 });

  const groups = useMemo(() => splitTables(board), [board]);
  const visibleCategories = useMemo(() => filterMenu(menu, { query, categoryId }), [menu, query, categoryId]);
  const summary = useMemo(() => cartSummary(lines), [lines]);

  useEffect(() => {
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const stored = await readQueue();
      setQueue(waiterQueueSummary(stored, Date.now()));
    } catch {
      setQueue({ pending: 0, ready: 0, failed: 0, nextRetryMs: 0 });
    }
  }, []);

  /** Phase 32 — jo order offline queue mein hain unhein bhejna. */
  const flushQueue = useCallback(async () => {
    try {
      let current = await readQueue();
      const ready = dueOrders(current, Date.now());

      for (const order of ready) {
        try {
          const response = await fetch("/api/pos/orders", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: order.payload,
          });

          if (response.ok) {
            await deleteQueuedOrder(order.clientOrderId);
            current = current.filter((queued) => queued.clientOrderId !== order.clientOrderId);
            setFlash({ kind: "ok", text: tr("Offline order sent") });
            continue;
          }

          const updated = markFailed(current, order.clientOrderId, `http_${response.status}`, Date.now());
          const target = updated.find((queued) => queued.clientOrderId === order.clientOrderId);
          if (target) await writeQueuedOrder(target);
          current = updated;
        } catch {
          const updated = markFailed(current, order.clientOrderId, "network", Date.now());
          const target = updated.find((queued) => queued.clientOrderId === order.clientOrderId);
          if (target) await writeQueuedOrder(target);
          current = updated;
        }
      }

      setQueue(waiterQueueSummary(current, Date.now()));
      if (ready.length > 0) router.refresh();
    } catch {
      // IndexedDB na khule to koi masla nahi — online hi chalte rahenge
    }
  }, [router, tr]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    if (!online) return;
    void flushQueue();
    const timer = window.setInterval(() => void flushQueue(), 15_000);
    return () => window.clearInterval(timer);
  }, [flushQueue, online]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const loadBill = useCallback(
    async (tableId: string) => {
      setBillLoading(true);
      try {
        const response = await fetch(`/api/pos/tables/${tableId}/orders`, { cache: "no-store" });
        setBill(response.ok ? ((await response.json()) as TableBillResponse) : null);
      } catch {
        setBill(null);
      } finally {
        setBillLoading(false);
      }
    },
    [],
  );

  const loadClaims = useCallback(async (tableId: string | null) => {
    try {
      const response = await fetch(
        tableId ? `/api/pos/claims?tableId=${tableId}` : "/api/pos/claims?scope=branch",
        { cache: "no-store" },
      );
      if (!response.ok) return;
      const data = (await response.json()) as { claims?: ClaimRow[] };
      if (tableId) setClaims(data.claims ?? []);
      else setBranchClaims(data.claims ?? []);
    } catch {
      // net nahi — purani list chalti rahe
    }
  }, []);

  useEffect(() => {
    void loadClaims(null);
    const timer = setInterval(() => void loadClaims(null), 30_000);
    return () => clearInterval(timer);
  }, [loadClaims]);

  const decideClaim = useCallback(
    async (claimId: string, action: "confirm" | "reject", reason?: string) => {
      setClaimBusy(claimId);
      try {
        const response = await fetch("/api/pos/claims", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, claimId, reason }),
        });

        const data = (await response.json().catch(() => ({}))) as { error?: string };

        if (!response.ok) {
          const key =
            data.error === "needs_manager"
              ? "Ye raqam bari hai — cashier ya manager confirm karega"
              : data.error === "bill_changed"
                ? "Bill badal gaya — customer ko dobara batao"
                : data.error === "not_pending"
                  ? "Ye dawa pehle hi decide ho chuki hai"
                  : "Kaam nahi hua — dobara koshish karein";
          setFlash({ kind: "error", text: tr(key) });
          return;
        }

        setFlash({
          kind: "ok",
          text: action === "confirm" ? tr("Payment mil gayi — bill update ho gaya") : tr("Dawa mana kar di"),
        });
        setRejecting(null);
        if (selected) {
          await Promise.all([loadClaims(selected.id), loadBill(selected.id)]);
        }
        await loadClaims(null);
        router.refresh();
      } catch {
        setFlash({ kind: "error", text: tr("Kaam nahi hua — dobara koshish karein") });
      } finally {
        setClaimBusy(null);
      }
    },
    [loadBill, loadClaims, router, selected, tr],
  );

  const openTable = useCallback(
    (table: WaiterTable) => {
      setSelected(table);
      setLines([]);
      setQuery("");
      setCategoryId(null);
      setBill(null);
      setClaims([]);
      if (table.busy || table.dueMinor > 0) void loadBill(table.id);
      void loadClaims(table.id);
    },
    [loadBill, loadClaims],
  );

  const decideOrder = useCallback(
    async (orderId: string, action: "confirm" | "reject") => {
      try {
        const response = await fetch("/api/pos/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, orderId }),
        });
        if (!response.ok) throw new Error("failed");
        router.refresh();
      } catch {
        setFlash({ kind: "error", text: tr("Could not save — try again") });
      }
    },
    [router, tr],
  );

  const resolveRequest = useCallback(
    async (requestId: string) => {
      try {
        const response = await fetch("/api/pos/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "resolve", requestId }),
        });
        if (!response.ok) throw new Error("failed");
        router.refresh();
      } catch {
        setFlash({ kind: "error", text: tr("Could not save — try again") });
      }
    },
    [router, tr],
  );

  const closeSheet = useCallback(() => {
    setSelected(null);
    setLines([]);
    setQuery("");
    setCategoryId(null);
    setBill(null);
  }, []);

  const onAdd = useCallback(
    (itemId: string) => {
      const item = menu.categories.flatMap((category) => category.items).find((entry) => entry.id === itemId);
      if (!item || !item.isAvailable) return;

      const groups = groupsForItem(menu.modifierGroups, item.id);
      if (needsModifierSheet(menu.modifierGroups, item.id) && groups.length > 0) {
        setModifierItem(item);
        setModifierSelection(defaultSelection(groups));
        return;
      }

      setLines((previous) => addItem(previous, item, crypto.randomUUID(), course));
    },
    [course, menu.categories, menu.modifierGroups],
  );

  const toggleOption = useCallback(
    (groupId: string, optionId: string) => {
      const group = menu.modifierGroups.find((row) => row.id === groupId);
      if (!group) return;

      setModifierSelection((previous) => {
        const current = previous[groupId] ?? [];
        const next = current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : group.maxSelect === 1
            ? [optionId]
            : [...current, optionId];

        return { ...previous, [groupId]: next };
      });
    },
    [menu.modifierGroups],
  );

  const confirmModifiers = useCallback(() => {
    if (!modifierItem) return;
    const groups = groupsForItem(menu.modifierGroups, modifierItem.id);
    if (validateSelection(groups, modifierSelection) !== null) return;

    const modifiers: WaiterModifier[] = selectionToModifiers(groups, modifierSelection);
    setLines((previous) => addItem(previous, modifierItem, crypto.randomUUID(), course, modifiers));
    setModifierItem(null);
    setModifierSelection({});
  }, [course, menu.modifierGroups, modifierItem, modifierSelection]);

  const onQuantity = useCallback((lineId: string, deltaMilli: number) => {
    setLines((previous) => changeQuantity(previous, lineId, deltaMilli));
  }, []);

  const sendToKitchen = useCallback(async () => {
    if (!selected) return;
    const body = buildOrderBody({
      tenantId,
      tableId: selected.id,
      clientOrderId: crypto.randomUUID(),
      lines,
    });
    if (!body) return;

    setSending(true);

    // Phase 32 — net nahi hai to order queue mein (baad mein khud chala jayega)
    if (!online) {
      const queued = createQueuedOrder({
        clientOrderId: String(body.clientOrderId),
        idempotencyKey: String(body.idempotencyKey),
        payload: JSON.stringify(body),
        now: Date.now(),
      });

      try {
        await writeQueuedOrder(queued);
        await refreshQueue();
        setLines([]);
        setFlash({ kind: "ok", text: tr("Offline — order will be sent when the network is back") });
      } catch {
        setFlash({ kind: "error", text: tr("Order could not be sent — try again") });
      } finally {
        setSending(false);
      }
      return;
    }

    try {
      const response = await fetch("/api/pos/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        setFlash({ kind: "error", text: tr("Order could not be sent — try again") });
        setSending(false);
        return;
      }

      const data = (await response.json()) as { orderNumber: number; totals: { totalMinor: number } };
      setFlash({ kind: "ok", text: `${tr("Order sent")} #${data.orderNumber}` });

      setLines([]);
      setBoard((previous) =>
        previous.map((table) =>
          table.id === selected.id
            ? { ...table, busy: true, dueMinor: table.dueMinor + data.totals.totalMinor }
            : table,
        ),
      );
      await loadBill(selected.id);
      router.refresh();
    } catch {
      // network gir gaya — order queue mein rakh dein
      try {
        await writeQueuedOrder(
          createQueuedOrder({
            clientOrderId: String(body.clientOrderId),
            idempotencyKey: String(body.idempotencyKey),
            payload: JSON.stringify(body),
            now: Date.now(),
          }),
        );
        await refreshQueue();
        setLines([]);
        setFlash({ kind: "ok", text: tr("Offline — order will be sent when the network is back") });
      } catch {
        setFlash({ kind: "error", text: tr("Order could not be sent — try again") });
      }
    } finally {
      setSending(false);
    }
  }, [lines, loadBill, online, refreshQueue, router, selected, tenantId, tr]);

  const toneStyles: Record<string, string> = {
    free: "border-border bg-card hover:bg-muted",
    running: "border-amber-500/40 bg-amber-500/5",
    due: "border-emerald-600/40 bg-emerald-600/5",
  };

  const toneLabel = (tone: string) =>
    tone === "free" ? tr("Free") : tone === "due" ? tr("Bill due") : tr("Running");

  const pendingCount = (tableId: string) =>
    branchClaims.filter((row) => row.status === "pending" && row.tableId === tableId).length;

  const renderTable = (table: WaiterTable) => {
    const tone = tableTone(table);
    return (
      <button
        key={table.id}
        type="button"
        onClick={() => openTable(table)}
        aria-label={`${table.label} — ${toneLabel(tone)}`}
        className={`flex min-h-[92px] flex-col justify-between rounded-lg border p-3 text-start active:scale-[0.99] ${toneStyles[tone]}`}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="font-heading text-lg font-semibold leading-none">{table.code}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] ${
              tone === "free"
                ? "bg-muted text-muted-foreground"
                : tone === "due"
                  ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
            }`}
          >
            {toneLabel(tone)}
          </span>
        </span>
        <span className="mt-2 block text-xs text-muted-foreground">
          {table.seats} {tr("seats")}
          {table.waiterName ? ` · ${table.waiterName}` : ""}
        </span>
        {table.dueMinor > 0 && (
          <span className="mt-1 block text-sm font-medium">{money(table.dueMinor)}</span>
        )}
        {pendingCount(table.id) > 0 && (
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
            <Icon name="wallet" className="size-3" />
            {pendingCount(table.id)} {tr("payment claim")}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {queueBadge(queue) && (
        <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-md bg-amber-500/10 p-2 text-xs">
          <span>
            {queueBadge(queue)?.kind === "failed"
              ? `${queue.failed} ${tr("orders failed — try again")}`
              : `${queue.pending} ${tr("orders waiting to sync")}`}
          </span>
          <button
            type="button"
            onClick={() => void flushQueue()}
            disabled={!online}
            className="min-h-[36px] rounded-md border px-2 disabled:opacity-40"
          >
            {tr("Sync now")}
          </button>
        </div>
      )}

      {flash && (
        <p
          role="status"
          className={`mx-3 mt-2 rounded-md p-2 text-sm ${
            flash.kind === "ok" ? "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400" : "bg-destructive/10 text-destructive"
          }`}
        >
          {flash.text}
        </p>
      )}

      {confirmations.length > 0 && (
        <section className="mx-3 mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
          <h2 className="text-xs font-medium uppercase tracking-wide text-amber-700">
            {tr("Confirm before kitchen")}
          </h2>
          <ul className="mt-1 space-y-1">
            {confirmations.map((row) => (
              <li key={row.orderId} className="flex flex-wrap items-center gap-2 text-sm">
                <span>
                  {row.tableCode} · #{row.orderNumber} · {money(row.totalMinor)}
                  {row.reason ? ` · ${row.reason}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => void decideOrder(row.orderId, "confirm")}
                  className="ms-auto min-h-[44px] rounded-md bg-primary px-3 text-sm text-primary-foreground"
                >
                  {tr("Confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => void decideOrder(row.orderId, "reject")}
                  className="min-h-[44px] rounded-md border px-3 text-sm"
                >
                  {tr("Cancel")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {serviceRequests.length > 0 && (
        <section className="mx-3 mt-2 rounded-md border p-2">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {tr("Table requests")}
          </h2>
          <ul className="mt-1 space-y-1">
            {serviceRequests.map((row) => (
              <li key={row.id} className="flex items-center gap-2 text-sm">
                <span>
                  {row.tableCode} · {row.label}
                </span>
                <button
                  type="button"
                  onClick={() => void resolveRequest(row.id)}
                  className="ms-auto min-h-[44px] rounded-md border px-3 text-sm"
                >
                  {tr("Done")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-24 pt-3">
        {groups.mine.length > 0 && (
          <section className="mb-4">
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Icon name="id-badge" className="size-3.5" />
              {tr("My tables")}
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {groups.mine.map(renderTable)}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <Icon name="table" className="size-3.5" />
            {groups.mine.length > 0 ? tr("All tables") : tr("Tables")}
          </h2>
          {groups.mine.length === 0 && groups.others.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
              {tr("Nothing here yet")}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {groups.others.map(renderTable)}
            </div>
          )}
        </section>
      </div>

      {modifierItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={itemLabel(modifierItem, locale)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-xl bg-card p-4 sm:rounded-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading text-base font-semibold">{itemLabel(modifierItem, locale)}</h2>
              <button
                type="button"
                onClick={() => setModifierItem(null)}
                aria-label={tr("Close")}
                className="flex size-11 items-center justify-center rounded-md border"
              >
                <Icon name="x" className="size-4" />
              </button>
            </div>

            {groupsForItem(menu.modifierGroups, modifierItem.id).map((group) => (
              <section key={group.id} className="mt-3">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {group.name}
                  {group.isRequired && <span className="ms-1 text-destructive">*</span>}
                </h3>
                <ul className="mt-1 space-y-1">
                  {group.options.map((option) => {
                    const picked = (modifierSelection[group.id] ?? []).includes(option.id);
                    return (
                      <li key={option.id}>
                        <button
                          type="button"
                          aria-pressed={picked}
                          onClick={() => toggleOption(group.id, option.id)}
                          className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-md border px-3 text-sm ${
                            picked ? "bg-primary/10" : "bg-card"
                          }`}
                        >
                          <span>{option.name}</span>
                          <span className="tabular-nums text-muted-foreground">
                            {option.priceDeltaMinor === 0 ? "" : `+${money(option.priceDeltaMinor)}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            <Button type="button" onClick={confirmModifiers} className="mt-4 h-12 w-full">
              {tr("Add to order")}
            </Button>
          </div>
        </div>
      )}

      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.label}
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
        >
          <div className="flex h-[92vh] w-full max-w-lg flex-col rounded-t-xl bg-card sm:h-[88vh] sm:rounded-xl">
            <header className="flex items-center gap-2 border-b px-3 py-2">
              <div className="min-w-0">
                <h2 className="flex items-center gap-1.5 font-heading text-base font-semibold">
                  <Icon name="table" className="size-4 text-muted-foreground" />
                  {selected.label}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {selected.seats} {tr("seats")}
                  {selected.waiterName ? ` · ${selected.waiterName}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={closeSheet}
                aria-label={tr("Close")}
                className="ms-auto flex size-11 items-center justify-center rounded-md border"
              >
                <Icon name="x" className="size-4" />
              </button>
            </header>

            {claims.filter((row) => row.status === "pending").length > 0 && (
              <section className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-2">
                <h3 className="flex items-center justify-between text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
                  <span>{tr("Payment claims")}</span>
                  <button
                    type="button"
                    onClick={() => void loadClaims(selected.id)}
                    className="flex min-h-[32px] items-center gap-1 rounded-md px-1.5 text-[11px] underline"
                  >
                    <Icon name="rotate-ccw" className="size-3" />
                    {tr("Refresh")}
                  </button>
                </h3>

                <ul className="mt-1 space-y-1.5">
                  {claims
                    .filter((row) => row.status === "pending")
                    .map((row) => (
                      <li key={row.id} className="rounded-md border bg-card p-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-medium">
                              #{row.orderNumber} · {money(row.amountMinor)}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {tr(methodLabelKey(row.methodCode))} · {row.reference}
                            </p>
                            <p className="text-[11px] text-amber-700 dark:text-amber-400">
                              {waitingLabel(row.waitingMinutes)} {tr("pehle")}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                            {tr("Pending")}
                          </span>
                        </div>

                        {rejecting?.id === row.id ? (
                          <div className="mt-2 flex items-end gap-1.5">
                            <label className="flex-1 text-[11px]">
                              {tr("Wajah")}
                              <input
                                value={rejecting.reason}
                                onChange={(event) => setRejecting({ id: row.id, reason: event.target.value })}
                                className="mt-0.5 h-10 w-full rounded-md border bg-background px-2 text-sm"
                                placeholder={tr("screenshot match nahi")}
                              />
                            </label>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void decideClaim(row.id, "reject", rejecting.reason)}
                              disabled={claimBusy === row.id || rejecting.reason.trim().length < 3}
                              className="min-h-[40px]"
                            >
                              {tr("Manaye")}
                            </Button>
                            <button
                              type="button"
                              onClick={() => setRejecting(null)}
                              aria-label={tr("Cancel")}
                              className="flex size-10 items-center justify-center rounded-md border"
                            >
                              <Icon name="x" className="size-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="mt-2 flex gap-1.5">
                            <Button
                              type="button"
                              onClick={() => void decideClaim(row.id, "confirm")}
                              disabled={claimBusy === row.id}
                              className="h-11 flex-1 text-sm"
                            >
                              <Icon name="check" className="me-1 size-4" />
                              {tr("Payment mili")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setRejecting({ id: row.id, reason: "" })}
                              disabled={claimBusy === row.id}
                              className="h-11"
                            >
                              {tr("Nahi mili")}
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                </ul>

                <p className="mt-1 text-[11px] text-muted-foreground">
                  {tr("Customer ka screenshot dekhein, amount match karein, phir confirm karein.")}
                </p>
              </section>
            )}

            {(selected.busy || selected.dueMinor > 0) && (
              <section className="border-b bg-muted/30 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {tr("Running orders")}
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadBill(selected.id)}
                    className="flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs underline"
                  >
                    <Icon name="rotate-ccw" className="size-3.5" />
                    {tr("Refresh")}
                  </button>
                </div>

                {billLoading && <p className="text-xs text-muted-foreground">{tr("Loading…")}</p>}

                {!billLoading && bill && bill.orders.length === 0 && (
                  <p className="text-xs text-muted-foreground">{tr("Nothing here yet")}</p>
                )}

                {!billLoading && bill && bill.orders.length > 0 && (
                  <ul className="mt-1 space-y-1">
                    {bill.orders.map((order) => (
                      <li key={order.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium">#{order.orderNumber}</span>
                        <span className="text-muted-foreground">
                          {tr(STATUS_LABELS[order.status] ?? order.status)}
                        </span>
                        <span className="ms-auto tabular-nums">{money(order.dueMinor)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {bill && bill.orders.length > 0 && (
                  <p className="mt-1 flex items-center justify-between border-t pt-1 text-xs font-medium">
                    <span>{tr("Total")}</span>
                    <span className="tabular-nums">{money(bill.totals.dueMinor)}</span>
                  </p>
                )}
              </section>
            )}

            <div className="flex gap-1.5 border-b px-3 py-2">
              <label className="relative flex-1">
                <span className="sr-only">{tr("Search items")}</span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={tr("Search items")}
                  className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                />
              </label>
            </div>

            {/* Phase 30 — course: 1 foran, 2+ hold (kitchen fire karega) */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5">
              <span className="shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                {tr("Course")}
              </span>
              {COURSE_CHOICES.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => setCourse(choice)}
                  aria-pressed={course === choice}
                  className={`h-8 min-w-[36px] shrink-0 rounded-full border px-2 text-xs ${
                    course === choice ? "bg-foreground text-background" : "bg-card"
                  }`}
                >
                  {choice}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5 overflow-x-auto border-b px-3 py-2">
              <button
                type="button"
                onClick={() => setCategoryId(null)}
                className={`h-9 shrink-0 rounded-full border px-3 text-xs ${
                  categoryId === null ? "bg-foreground text-background" : "bg-card"
                }`}
              >
                {tr("All")}
              </button>
              {menu.categories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setCategoryId(category.id === categoryId ? null : category.id)}
                  className={`h-9 shrink-0 rounded-full border px-3 text-xs ${
                    categoryId === category.id ? "bg-foreground text-background" : "bg-card"
                  }`}
                >
                  {itemLabel(category, locale)}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {visibleCategories.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">{tr("No items found")}</p>
              )}

              {visibleCategories.map((category) => (
                <section key={category.id} className="mb-3">
                  <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {itemLabel(category, locale)}
                  </h3>
                  <ul className="space-y-1">
                    {category.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          disabled={!item.isAvailable}
                          onClick={() => onAdd(item.id)}
                          className="flex min-h-[52px] w-full items-center justify-between gap-2 rounded-md border px-3 text-start text-sm disabled:opacity-40"
                        >
                          <span className="min-w-0">
                            <span className="block truncate">{itemLabel(item, locale)}</span>
                            {!item.isAvailable && (
                              <span className="block text-xs text-muted-foreground">{tr("Unavailable")}</span>
                            )}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {money(item.priceMinor)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {lines.length > 0 && (
              <section className="max-h-[30vh] overflow-y-auto border-t px-3 py-2">
                <h3 className="mb-1 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <span>{tr("Items")}</span>
                  <span className="tabular-nums">{money(summary.subtotalMinor)}</span>
                </h3>
                <ul className="space-y-1">
                  {lines.map((line) => (
                    <li key={line.lineId} className="flex items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          {line.course > 1 && (
                            <span className="me-1 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                              {`C${line.course}`}
                            </span>
                          )}
                          {itemLabel(line, locale)}
                          <span className="ms-1 text-xs text-muted-foreground tabular-nums">
                            {money(lineTotalMinor(line))}
                          </span>
                        </span>
                        {line.modifiers.length > 0 && (
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {line.modifiers.map((modifier) => modifier.name).join(", ")}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onQuantity(line.lineId, line.isWeighed ? -250 : -1000)}
                          aria-label={`${tr("Items")} −`}
                          className="flex size-9 items-center justify-center rounded-md border"
                        >
                          −
                        </button>
                        <span className="w-12 text-center tabular-nums">
                          {(line.quantityMilli / 1000).toFixed(line.isWeighed ? 3 : 0)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onQuantity(line.lineId, line.isWeighed ? 250 : 1000)}
                          aria-label={`${tr("Items")} +`}
                          className="flex size-9 items-center justify-center rounded-md border"
                        >
                          +
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <footer
              className="border-t px-3 py-2"
              style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
            >
              <Button
                type="button"
                onClick={() => void sendToKitchen()}
                disabled={lines.length === 0 || sending}
                className="h-12 w-full text-sm"
              >
                <Icon name="flame" className="me-1.5 size-4" />
                {sending ? tr("Loading…") : `${tr("Send to kitchen")} · ${money(summary.subtotalMinor)}`}
              </Button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

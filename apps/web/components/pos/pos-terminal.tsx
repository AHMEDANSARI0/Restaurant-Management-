"use client";

import { Icon } from "@/components/icons";
import { COURSE_CHOICES } from "@/lib/pos/courses";
import { useTr } from "@/lib/i18n/client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@restaurant/money";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { PosMenu, PosMenuItem, PosModifierGroup } from "@/lib/pos/menu";
import { buildBillingInput, priceLines } from "@/lib/pos/pricing";

import {
  createQueuedOrder,
  dueOrders,
  markFailed,
  pendingCount,
  type QueuedOrder,
} from "@/lib/offline/queue-core";
import { deleteQueuedOrder, readQueue, writeCachedMenu, writeQueuedOrder } from "@/lib/offline/store";
import { PaymentSheet, type PaymentMethod } from "@/components/pos/payment-sheet";
import { DiscountSheet, type AppliedDiscount } from "@/components/pos/discount-sheet";
import { DealSheet } from "@/components/pos/deal-sheet";
import { ScanCapture } from "@/components/pos/scan-capture";
import { TableBillSheet } from "@/components/pos/table-bill-sheet";
import { DraftsPanel } from "@/components/pos/drafts-panel";
import { deviceId, useDraftSync } from "@/components/pos/use-draft-sync";
import type { DraftLine, DraftSummary } from "@/lib/pos/draft-state";
import { clearOrderPlan, isSent, sendableLines, type ClearPlan } from "@/lib/pos/send-rules";

type TerminalSettings = {
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
  roundingUnitMinor: number;
  serviceChargePercentBps: number;
  taxMode: "inclusive" | "exclusive";
};

type CartLine = {
  lineId: string;
  item: PosMenuItem;
  quantityMilli: number;
  modifiers: { optionId: string; name: string; priceDeltaMinor: number; quantity: number }[];
  /** Phase 34 — course (1 = foran, 2+ = hold). */
  course: number;
};

/** Phase 22 — dine-in table ka chhota view (POS ko poora board nahi chahiye). */
export type PosTableOption = {
  id: string;
  label: string;
  code: string;
  seats: number;
  busy: boolean;
  dueMinor: number;
  /** Phase 23 — is table ka waiter aur kya ye meri table hai. */
  waiterName?: string | null;
  mine?: boolean;
};

type Props = {
  menu: PosMenu;
  settings: TerminalSettings;
  tenantId: string;
  profileRole: string;
  paymentMethods: PaymentMethod[];
  tables?: PosTableOption[];
};

type PendingOrder = {
  orderId: string;
  orderNumber: number;
  totalMinor: number;
};

export function PosTerminal({ menu, settings, tenantId, profileRole, paymentMethods, tables = [] }: Props) {
  const tr = useTr();
  const canManageDiscounts = profileRole === "owner" || profileRole === "manager";
  const [cart, setCart] = useState<CartLine[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>(menu.categories[0]?.id ?? "");
  const [modifierSheetItem, setModifierSheetItem] = useState<PosMenuItem | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string[]>>({});
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedOrder[]>([]);
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<PendingOrder | null>(null);
  const [discountSheetOpen, setDiscountSheetOpen] = useState(false);
  /** Phase 58 — deals (combo / happy hour) aur scanner. */
  const [dealSheetOpen, setDealSheetOpen] = useState(false);
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  /** Phase 19 — mobile par cart ek slide-up sheet hai (desktop par side panel). */
  const [cartOpen, setCartOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [sentLines, setSentLines] = useState<Record<string, number>>({});
  const [clearOpen, setClearOpen] = useState(false);
  const [clearReason, setClearReason] = useState("");
  const [training, setTraining] = useState(false);
  const [scanBuffer, setScanBuffer] = useState("");
  const [kdsDown, setKdsDown] = useState(false);
  /** Phase 22 — dine-in ya takeaway, aur kaunsi table. */
  const [orderType, setOrderType] = useState<"dine_in" | "takeaway">("takeaway");
  const [tableId, setTableId] = useState<string>("");
  // Phase 51 (M2): working order server par rehta hai — pehla tap draft banata hai.
  const draftSync = useDraftSync({ orderType, tableId, isTraining: training });
  const { state: draftState, save: saveDraft, refresh: refreshDraft } = draftSync;
  const [tableState, setTableState] = useState<PosTableOption[]>(tables);
  /** Phase 24 — table ka poora bill (kai order, split). */
  const [billOpen, setBillOpen] = useState(false);
  /** Phase 43 — settled bill ke baad dusra round. */
  const [addon, setAddon] = useState<{ parentOrderId: string; round: number; tableId: string } | null>(
    null,
  );
  const syncing = useRef(false);

  const currency = useMemo(() => {
    const base = (CURRENCIES[settings.currencyCode as CurrencyCode] ?? CURRENCIES.PKR);
    return { ...base, exponent: settings.currencyExponent, symbol: settings.currencySymbol };
  }, [settings.currencyCode, settings.currencyExponent, settings.currencySymbol]);

  const money = useCallback(
    (minor: number) =>
      formatMoney(minor, { currency, displayDecimals: settings.displayDecimals, locale: "en-PK" }),
    [currency, settings.displayDecimals],
  );

  const subtotalCap = useMemo(() => {
    const gross = cart.reduce((sum, line) => {
      const pricing = menu.pricing.find((row) => row.itemId === line.item.id);
      const unit = pricing?.basePriceMinor ?? 0;
      const perUnitModifiers = line.modifiers.reduce((acc, modifier) => acc + modifier.priceDeltaMinor, 0);
      return sum + Math.round(((unit + perUnitModifiers) * line.quantityMilli) / 1000);
    }, 0);
    return Math.max(gross, 0);
  }, [cart, menu.pricing]);

  const totals = useMemo(() => {
    if (cart.length === 0) return null;
    try {
      const lines = buildBillingInput(
        cart.map((line) => ({
          lineId: line.lineId,
          itemId: line.item.id,
          quantityMilli: line.quantityMilli,
          modifiers: line.modifiers,
        })),
        { menu: new Map(menu.pricing.map((row) => [row.itemId, row])) },
      );
      return priceLines(lines, {
        menu: new Map(menu.pricing.map((row) => [row.itemId, row])),
        orderDiscountMinor: Math.min(discount?.discountMinor ?? 0, subtotalCap),
        serviceChargePercentBps: settings.serviceChargePercentBps,
        roundingUnitMinor: settings.roundingUnitMinor,
      });
    } catch {
      return null;
    }
  }, [cart, discount?.discountMinor, menu.pricing, settings.serviceChargePercentBps, settings.roundingUnitMinor]);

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

  useEffect(() => {
    readQueue()
      .then(setQueue)
      .catch(() => setQueue([]));
  }, []);

  const flushQueue = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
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
            current = current.filter((q) => q.clientOrderId !== order.clientOrderId);
            continue;
          }

          if (response.status === 400 || response.status === 401) {
            const text = await response.text();
            const updated = markFailed(current, order.clientOrderId, text.slice(0, 200), Date.now());
            const target = updated.find((q) => q.clientOrderId === order.clientOrderId);
            if (target) await writeQueuedOrder(target);
            current = updated;
            continue;
          }

          const updated = markFailed(current, order.clientOrderId, `http_${response.status}`, Date.now());
          const target = updated.find((q) => q.clientOrderId === order.clientOrderId);
          if (target) await writeQueuedOrder(target);
          current = updated;
        } catch {
          const updated = markFailed(current, order.clientOrderId, "network", Date.now());
          const target = updated.find((q) => q.clientOrderId === order.clientOrderId);
          if (target) await writeQueuedOrder(target);
          current = updated;
        }
      }

      setQueue(current);
    } finally {
      syncing.current = false;
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    void flushQueue();
    const timer = window.setInterval(() => void flushQueue(), 15_000);
    return () => window.clearInterval(timer);
  }, [online, flushQueue]);

  // Phase 20: menu IndexedDB mein rakh lein — internet jaye to bhi POS ka data mojood rahe.
  useEffect(() => {
    if (!online) return;
    void writeCachedMenu({
      tenantId,
      version: Date.now(),
      cachedAt: Date.now(),
      payload: JSON.stringify(menu),
    }).catch(() => {
      // cache na bane to koi masla nahi
    });
  }, [menu, online, tenantId]);

  // Mobile sheet: Esc se band ho, aur khula ho to peeche ka page scroll na ho.
  useEffect(() => {
    if (!cartOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCartOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [cartOpen]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // Phase 53 — kitchen screen zinda hai? Na ho to ticket printer par bhejne ki hidayat.
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const response = await fetch("/api/kds/health", { cache: "no-store" });
        if (alive) setKdsDown(!response.ok);
      } catch {
        if (alive) setKdsDown(true);
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  // Phase 34 — naye items kis course mein jayen (KDS par hold chalta hai)
  const [course, setCourse] = useState(1);

  const groupsForItem = useCallback(
    (itemId: string): PosModifierGroup[] =>
      menu.modifierGroups.filter((group) => group.itemIds.includes(itemId)),
    [menu.modifierGroups],
  );

  const addToCart = useCallback((item: PosMenuItem, modifiers: CartLine["modifiers"]) => {
    setCart((previous) => [
      ...previous,
      {
        lineId: crypto.randomUUID(),
        item,
        quantityMilli: 1000,
        modifiers,
        course,
      },
    ]);
  }, []);

  /**
   * Phase 58 — scanner/keyboard-first mode `ScanCapture` se aata hai (neeche JSX
   * mein). Purana Phase-52 handler hata diya gaya: do listeners ek hi scan par
   * do dafa item daal dete the.
   */
  const scanItems = useMemo(
    () => menu.categories.flatMap((category) => category.items).map((item) => ({ id: item.id, sku: item.sku, name: item.name })),
    [menu.categories],
  );

  const onScanPick = useCallback(
    (scanned: { id: string }) => {
      const item = menu.categories.flatMap((category) => category.items).find((entry) => entry.id === scanned.id);
      if (!item || !item.isAvailable) return;
      setScanBuffer(item.sku ?? item.name);
      window.setTimeout(() => setScanBuffer(""), 2_000);
      addToCart(item, []);
    },
    [addToCart, menu.categories],
  );

  const onShortcut = useCallback(
    (shortcut: string) => {
      if (shortcut === "new_order") {
        if (cart.length > 0) setClearOpen(true);
        return;
      }
      if (shortcut === "payment") setBillOpen(true);
      if (shortcut === "hold") void refreshDraft();
      if (shortcut === "close") {
        setDiscountSheetOpen(false);
        setDealSheetOpen(false);
        setModifierSheetItem(null);
        return;
      }
    },
    [cart.length, refreshDraft],
  );

  const onSelectItem = useCallback(
    (item: PosMenuItem) => {
      if (!item.isAvailable) return;
      const groups = groupsForItem(item.id);
      if (groups.length === 0) {
        addToCart(item, []);
        return;
      }
      setModifierSheetItem(item);
      const preset: Record<string, string[]> = {};
      for (const group of groups) {
        preset[group.id] = group.isRequired && group.options[0] ? [group.options[0].id] : [];
      }
      setSelectedOptions(preset);
    },
    [addToCart, groupsForItem],
  );

  const confirmModifiers = useCallback(() => {
    if (!modifierSheetItem) return;
    const groups = groupsForItem(modifierSheetItem.id);
    const chosen: CartLine["modifiers"] = [];

    for (const group of groups) {
      const ids = selectedOptions[group.id] ?? [];
      if (ids.length < group.minSelect) {
        setFlash({ kind: "error", text: `Select at least ${group.minSelect} for ${group.name}` });
        return;
      }
      for (const id of ids) {
        const option = group.options.find((o) => o.id === id);
        if (option) {
          chosen.push({ optionId: option.id, name: option.name, priceDeltaMinor: option.priceDeltaMinor, quantity: 1 });
        }
      }
    }

    addToCart(modifierSheetItem, chosen);
    setModifierSheetItem(null);
    setSelectedOptions({});
  }, [addToCart, groupsForItem, modifierSheetItem, selectedOptions]);

  const removeLine = useCallback((lineId: string) => {
    setCart((previous) => previous.filter((line) => line.lineId !== lineId));
  }, []);

  const bumpQuantity = useCallback((lineId: string, deltaMilli: number) => {
    setCart((previous) =>
      previous.map((line) =>
        line.lineId === lineId
          ? { ...line, quantityMilli: Math.max(250, line.quantityMilli + deltaMilli) }
          : line,
      ),
    );
  }, []);

  // Har change debounce ke sath server draft par jata hai (row_version ke sath).
  useEffect(() => {
    if (cart.length === 0) return;
    const lines: DraftLine[] = cart.map((line) => ({
      id: line.lineId,
      itemId: line.item.id,
      name: line.item.name,
      unitPriceMinor: line.item.priceMinor,
      quantityMilli: line.quantityMilli,
      modifiers: line.modifiers.map((modifier) => ({
        optionId: modifier.optionId,
        name: modifier.name,
        priceDeltaMinor: modifier.priceDeltaMinor,
        quantity: modifier.quantity,
      })),
      notes: null,
      course: line.course,
      seat: null,
      lineDiscountMinor: 0,
      status: "active" as const,
    }));
    saveDraft(lines);
  }, [cart, saveDraft]);

  const recallDraft = useCallback(
    (draft: DraftSummary) => {
      setDraftsOpen(false);
      setFlash({ kind: "ok", text: tr("Draft khol diya") });
      window.location.assign(`/pos?draft=${draft.id}`);
    },
    [tr],
  );

  // Phase 52 — screen par kitni lines kitchen ja chuki hain (rules server se aate hain).
  const cartDraftLines: DraftLine[] = cart.map((line) => ({
    id: line.lineId,
    itemId: line.item.id,
    name: line.item.name,
    unitPriceMinor: line.item.priceMinor,
    quantityMilli: line.quantityMilli,
    modifiers: line.modifiers.map((modifier) => ({
      optionId: modifier.optionId,
      name: modifier.name,
      priceDeltaMinor: modifier.priceDeltaMinor,
      quantity: modifier.quantity,
    })),
    notes: null,
    course: line.course,
    seat: null,
    lineDiscountMinor: 0,
    status: "active" as const,
    sentRound: sentLines[line.lineId] ?? null,
    sentAt: sentLines[line.lineId] ? new Date().toISOString() : null,
  }));

  const pendingSend = sendableLines(cartDraftLines);
  const clearPlan: ClearPlan = clearOrderPlan(cartDraftLines);

  /** Phase 52 — jo lines abhi tak kitchen nahi gayin, woh ek round mein bhejna. */
  const sendToKitchen = useCallback(async () => {
    const lines = sendableLines(cartDraftLines);
    if (lines.length === 0) {
      setFlash({ kind: "error", text: tr("Sab kuch pehle hi kitchen ja chuka hai.") });
      return;
    }

    const draftId = await draftSync.ensureDraft();
    if (!draftId) {
      setFlash({ kind: "error", text: tr("Draft server par nahi bani — internet check karein.") });
      return;
    }

    try {
      const response = await fetch(`/api/pos/drafts/${draftId}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send-round", lineIds: lines.map((line) => line.id) }),
      });

      if (!response.ok) {
        setFlash({ kind: "error", text: tr("Kitchen nahi bhej saka.") });
        return;
      }

      const body = (await response.json()) as { round: number };
      setSentLines((previous) => {
        const next = { ...previous };
        for (const line of lines) next[line.id] = body.round;
        return next;
      });
      setFlash({ kind: "ok", text: tr("Round {round} kitchen chala gaya.", { round: body.round }) });
    } catch {
      setFlash({ kind: "error", text: tr("Kitchen nahi bhej saka.") });
    }
  }, [cartDraftLines, draftSync, tr]);

  /** Phase 52 — clear order: bina bheji lines hatt ti hain, bheji hui void ke liye rukti hain. */
  const clearOrder = useCallback(async () => {
    if (clearReason.trim().length < 3) {
      setFlash({ kind: "error", text: tr("Wajah likhein (kam az kam 3 harf).") });
      return;
    }

    if (clearPlan.requiresVoid.length > 0) {
      setFlash({
        kind: "error",
        text: tr("{n} line kitchen ja chuki hai — usay void karein, clear se nahi hategi.", {
          n: clearPlan.requiresVoid.length,
        }),
      });
      return;
    }

    const draftId = await draftSync.ensureDraft();
    if (draftId) {
      const response = await fetch(`/api/pos/drafts/${draftId}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "clear", reason: clearReason.trim() }),
      });
      if (!response.ok) {
        setFlash({ kind: "error", text: tr("Order clear nahi hua.") });
        return;
      }
    }

    setCart([]);
    setSentLines({});
    setDiscount(null);
    draftSync.reset();
    setClearOpen(false);
    setClearReason("");
    setFlash({ kind: "ok", text: tr("Order clear ho gaya.") });
  }, [clearPlan.requiresVoid.length, clearReason, draftSync, tr]);

  const submitOrder = useCallback(async () => {
    if (cart.length === 0 || submitting) return;

    // Phase 22: dine-in order table ke baghair nahi — warna bill kis par jaye
    if (orderType === "dine_in" && tableState.length > 0 && !tableId) {
      setFlash({ kind: "error", text: tr("Pick a table first") });
      return;
    }
    setSubmitting(true);

    const clientOrderId = crypto.randomUUID();
    const payload = JSON.stringify({
      clientOrderId,
      idempotencyKey: `${tenantId}:${clientOrderId}`,
      orderType,
      isTraining: training,
      tableId: orderType === "dine_in" && tableId ? tableId : undefined,
      addonOf:
        orderType === "dine_in" && tableId && addon && addon.tableId === tableId
          ? addon.parentOrderId
          : undefined,
      discount:
        discount?.type === "deal"
          ? { type: "deal" as const, dealId: discount.dealId }
          : discount?.type === "coupon"
          ? { type: "coupon" as const, code: discount.code }
          : discount?.type === "manual"
            ? {
                type: "manual" as const,
                valueType: discount.valueType,
                value: discount.value,
                reason: discount.reason,
              }
            : undefined,
      lines: cart.map((line) => ({
        lineId: line.lineId,
        itemId: line.item.id,
        quantityMilli: line.quantityMilli,
        modifiers: line.modifiers.map((m) => ({ optionId: m.optionId, quantity: m.quantity })),
        course: line.course,
      })),
    });

    const queued = createQueuedOrder({
      clientOrderId,
      idempotencyKey: `${tenantId}:${clientOrderId}`,
      payload,
      now: Date.now(),
    });

    setCart([]);
    setCartOpen(false);

    if (!online) {
      await writeQueuedOrder(queued);
      setQueue(await readQueue());
      setFlash({ kind: "ok", text: "Offline — order queued and will sync automatically" });
      setSubmitting(false);
      return;
    }

    try {
      const response = await fetch("/api/pos/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      });

      if (response.ok) {
        const data = (await response.json()) as {
          orderId: string;
          orderNumber: number;
          totals: { totalMinor: number };
          addonRound?: number | null;
        };
        setFlash({
          kind: "ok",
          text:
            data.addonRound && data.addonRound > 1
              ? `Add-on order #${data.orderNumber} · Round ${data.addonRound} saved`
              : `Order #${data.orderNumber} saved`,
        });
        if (addon) setAddon(null);

        // Phase 22: table ka bill foran update (page refresh ka intezaar nahi)
        if (orderType === "dine_in" && tableId) {
          setTableState((previous) =>
            previous.map((table) =>
              table.id === tableId
                ? { ...table, busy: true, dueMinor: table.dueMinor + data.totals.totalMinor }
                : table,
            ),
          );
        }
        setPendingOrder({
          orderId: data.orderId,
          orderNumber: data.orderNumber,
          totalMinor: data.totals.totalMinor,
        });
      } else {
        await writeQueuedOrder(queued);
        setQueue(await readQueue());
        setFlash({ kind: "error", text: "Saved locally — will retry when the connection is stable" });
      }
    } catch {
      await writeQueuedOrder(queued);
      setQueue(await readQueue());
      setFlash({ kind: "error", text: "Network lost — order queued" });
    }

    setDiscount(null);
    setSubmitting(false);
  }, [cart, discount, online, submitting, tenantId, orderType, tableId, tableState.length, addon, training, tr]);


  const categories = menu.categories;
  const visibleItems = categories.find((c) => c.id === activeCategory)?.items ?? [];
  const queued = pendingCount(queue);
  const modifierGroups = modifierSheetItem ? groupsForItem(modifierSheetItem.id) : [];
  const selectedTable = orderType === "dine_in" ? (tableState.find((t) => t.id === tableId) ?? null) : null;
  const dineInMissing = orderType === "dine_in" && tableState.length > 0 && !tableId;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 pb-28 lg:flex-row lg:pb-3">
      {clearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-lg bg-card p-4">
            <h2 className="font-heading text-base font-semibold">{tr("Order clear karein")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {clearPlan.requiresVoid.length > 0
                ? tr("{n} line kitchen ja chuki hai — pehle usay void karein.", { n: clearPlan.requiresVoid.length })
                : tr("{n} line hatt jayegi. Wajah likhna zaroori hai.", { n: clearPlan.removable.length })}
            </p>
            <input
              value={clearReason}
              onChange={(event) => setClearReason(event.target.value)}
              placeholder={tr("Wajah (kam az kam 3 harf)")}
              aria-label={tr("Wajah")}
              className="mt-3 min-h-[44px] w-full rounded-md border px-3 text-sm"
            />
            <div className="mt-3 flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="min-h-[44px] flex-1"
                onClick={() => void clearOrder()}
                disabled={clearPlan.requiresVoid.length > 0}
              >
                {tr("Clear karein")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-[44px]"
                onClick={() => {
                  setClearOpen(false);
                  setClearReason("");
                }}
              >
                {tr("Cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}

      <DraftsPanel
        open={draftsOpen}
        onClose={() => setDraftsOpen(false)}
        onRecall={recallDraft}
        deviceId={deviceId()}
      />
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        {draftState.conflict && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
            <span>
              {tr("Doosre device ne yeh order badal diya.")} (v{draftState.conflict.localVersion} → v
              {draftState.conflict.serverVersion})
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => void refreshDraft()}>
              {tr("Server se refresh karein")}
            </Button>
          </div>
        )}

        {kdsDown && (
          <div className="rounded-md bg-muted p-2 text-sm text-foreground">
            {tr("Kitchen screen se rabta nahi — ticket printer par bhejein.")}
          </div>
        )}

        {training && (
          <div className="rounded-md bg-muted p-2 text-sm text-foreground">
            {tr("Training mode chalu hai — is order par paisa nahi liya jata aur yeh asli sale mein nahi ginta.")}
          </div>
        )}

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Button type="button" size="sm" variant="outline" className="min-h-[44px]" onClick={() => setDraftsOpen(true)}>
            <Icon name="layers" className="size-4" />
            <span className="ms-1">{tr("Drafts")}</span>
          </Button>
          {draftState.draftId && (
            <Badge variant={draftState.saving ? "secondary" : "outline"} className="whitespace-nowrap">
              {draftState.saving ? tr("Draft save ho raha hai…") : `v${draftState.rowVersion}`}
            </Badge>
          )}
          {draftState.error && (
            <Badge variant="destructive" className="whitespace-nowrap">
              {tr("Draft server se nahi mila — aap ka kaam yahan mehfooz hai.")}
            </Badge>
          )}
          <Button
            type="button"
            size="sm"
            variant={training ? "destructive" : "outline"}
            className="min-h-[44px] whitespace-nowrap"
            onClick={() => setTraining((previous) => !previous)}
            aria-pressed={training}
            title={tr("Training mode: asli sale par asar nahi")}
          >
            {training ? tr("Training band karein") : tr("Training mode")}
          </Button>
          <a
            href="/pos/history"
            className="flex min-h-[44px] items-center gap-1 rounded-md border px-2 text-xs"
            title={tr("Order history")}
          >
            <Icon name="search" className="size-4 text-muted-foreground" />
            <span className="hidden sm:inline">{tr("Order history")}</span>
          </a>
          {scanBuffer && <Badge variant="secondary" className="whitespace-nowrap">{tr("Scan")}: {scanBuffer}</Badge>}
          <ScanCapture items={scanItems} onPick={onScanPick} onShortcut={onShortcut} />

          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              aria-pressed={category.id === activeCategory}
              className={`min-h-[44px] whitespace-nowrap rounded-md border px-3 text-sm ${
                category.id === activeCategory ? "bg-primary text-primary-foreground" : "bg-card"
              }`}
            >
              {category.name}
            </button>
          ))}
        </div>

        <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 xl:grid-cols-4">
          {visibleItems.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onSelectItem(item)}
                disabled={!item.isAvailable}
                className="flex h-full min-h-[104px] w-full flex-col justify-between gap-2 rounded-lg border bg-card p-3 text-left transition-transform active:scale-[0.99] disabled:opacity-50"
              >
                <span className="text-sm font-medium leading-tight">{item.name}</span>
                <span className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">{money(item.priceMinor)}</span>
                  {!item.isAvailable && <Badge variant="secondary">86</Badge>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* Mobile par neeche wali patti: total + "View cart" (sheet kholti hai) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted-foreground">
              {cart.length === 0
                ? tr("No items yet — tap an item")
                : `${cart.length} ${tr("items")} · ${online ? tr("Online") : tr("Offline")}${
                    selectedTable ? ` · ${selectedTable.label}` : ""
                  }`}
            </p>
            <p className="font-heading text-lg font-semibold tabular-nums">{money(totals?.totalMinor ?? 0)}</p>
          </div>
          <Button
            type="button"
            onClick={() => setCartOpen(true)}
            disabled={cart.length === 0}
            className="min-h-[48px] px-4"
          >
            {tr("View cart")}
            {cart.length > 0 && <span className="ms-1 rounded-full bg-primary-foreground/20 px-1.5 text-xs">{cart.length}</span>}
          </Button>
        </div>
      </div>

      {/*
        Ek hi cart panel — mobile par slide-up sheet, desktop (lg) par side panel.
        Is liye cart ka code do jagah nahi likha jata.
      */}
      <aside
        aria-label={tr("Order (bill)")}
        className={`fixed inset-x-0 bottom-0 z-40 flex max-h-[88vh] flex-col gap-3 rounded-t-2xl border-t bg-card p-3 shadow-2xl transition-transform duration-200 ease-out lg:static lg:z-auto lg:max-h-none lg:w-96 lg:translate-y-0 lg:rounded-lg lg:border lg:shadow-none ${
          cartOpen ? "translate-y-0" : "translate-y-full"
        }`}
      >
        <div className="mx-auto h-1.5 w-10 shrink-0 rounded-full bg-border lg:hidden" />
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-heading text-base font-semibold">{tr("Order (bill)")}</h2>
          <div className="flex items-center gap-2">
            <Badge variant={online ? "secondary" : "destructive"}>{online ? tr("Online") : tr("Offline")}</Badge>
            {queued > 0 && <Badge variant="outline">{queued} queued</Badge>}
            <button
              type="button"
              onClick={() => setCartOpen(false)}
              aria-label={tr("Close cart")}
              className="flex size-9 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted lg:hidden"
            >
              <Icon name="x" className="size-4" />
            </button>
          </div>
        </div>

        {/* Phase 22 — takeaway ya dine-in, aur dine-in par table (dropdown) */}
        <div className="rounded-md border p-2">
          <div className="flex items-center gap-1">
            {(
              [
                ["takeaway", tr("Takeaway")],
                ["dine_in", tr("Dine-in")],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setOrderType(value)}
                aria-pressed={orderType === value}
                className={`min-h-[40px] flex-1 rounded-md border px-2 text-sm ${
                  orderType === value ? "bg-primary text-primary-foreground" : "bg-card"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {orderType === "dine_in" && (
            <div className="mt-2">
              {tableState.length === 0 ? (
                <p className="text-xs text-muted-foreground">{tr("No tables yet — add them under Tables")}</p>
              ) : (
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">{tr("Table")}</span>
                  <select
                    aria-label={tr("Table")}
                    value={tableId}
                    onChange={(event) => {
                      setTableId(event.target.value);
                      setAddon(null);
                    }}
                    className="h-11 w-full rounded-md border bg-card px-2 text-sm"
                  >
                    <option value="">{tr("Pick a table")}</option>
                    {tableState.map((table) => (
                      <option key={table.id} value={table.id}>
                        {`${table.label} · ${
                          table.busy ? `${money(table.dueMinor)} ${tr("due")}` : tr("free")
                        }${table.mine ? ` · ${tr("mine")}` : table.waiterName ? ` · ${table.waiterName}` : ""}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {addon && addon.tableId === tableId && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-dashed p-2">
                  <p className="text-xs">
                    {tr("Add-on order")} · {tr("Round")} {addon.round} · {tr("Previous bill stays paid")}
                  </p>
                  <button
                    type="button"
                    onClick={() => setAddon(null)}
                    className="min-h-[32px] rounded-md border px-2 text-xs"
                  >
                    {tr("Cancel")}
                  </button>
                </div>
              )}

              {selectedTable && (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Icon name="table" className="size-3.5" />
                    {selectedTable.busy
                      ? `${tr("Bill so far")} ${money(selectedTable.dueMinor)}`
                      : `${selectedTable.seats} ${tr("seats")} · ${tr("free")}`}
                  </p>
                  <button
                    type="button"
                    onClick={() => setBillOpen(true)}
                    className="min-h-[36px] rounded-md border px-2 text-xs"
                  >
                    {tr("Table bill")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <ul className="flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto overscroll-contain">
          {cart.length === 0 && (
            <li className="text-sm text-muted-foreground">{tr("No items yet — tap an item")}</li>
          )}
          {/* Phase 34 — course: naye items kis course mein jayen */}
          <li className="flex items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{tr("Course")}</span>
            {COURSE_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={course === choice}
                onClick={() => setCourse(choice)}
                className={`h-9 min-w-[36px] rounded-full border px-2 text-xs ${
                  course === choice ? "bg-foreground text-background" : "bg-card"
                }`}
              >
                {choice}
              </button>
            ))}
          </li>

          {cart.map((line) => (
            <li key={line.lineId} className="rounded-md border p-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">
                    {line.course > 1 && (
                      <span className="me-1 rounded bg-muted px-1 text-[10px] uppercase text-muted-foreground">
                        {`C${line.course}`}
                      </span>
                    )}
                    {line.item.name}
                    {sentLines[line.lineId] && (
                      <span className="ms-1 rounded bg-foreground/10 px-1 text-[10px] uppercase text-foreground">
                        {tr("Kitchen")} R{sentLines[line.lineId]}
                      </span>
                    )}
                  </p>
                  {line.modifiers.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {line.modifiers.map((m) => m.name).join(", ")}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => removeLine(line.lineId)}
                  className="min-h-[30px] min-w-[30px] text-sm text-destructive"
                  aria-label={`Remove ${line.item.name}`}
                >
                  <Icon name="x" className="size-4" />
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => bumpQuantity(line.lineId, -250)}
                    className="h-11 w-11 rounded-md border text-lg"
                    aria-label="Decrease quantity"
                  >
                    −
                  </button>
                  <span className="w-12 text-center text-sm">
                    {(line.quantityMilli / 1000).toFixed(line.item.isWeighed ? 3 : 0)}
                  </span>
                  <button
                    type="button"
                    onClick={() => bumpQuantity(line.lineId, 250)}
                    className="h-11 w-11 rounded-md border text-lg"
                    aria-label="Increase quantity"
                  >
                    +
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="min-h-[44px] flex-1"
            onClick={() => void sendToKitchen()}
            disabled={pendingSend.length === 0}
            title={tr("Bheji na gayi lines kitchen bhejein")}
          >
            <Icon name="flame" className="size-4" />
            <span className="ms-1">{tr("Kitchen bhejein")} ({pendingSend.length})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-[44px]"
            onClick={() => setClearOpen(true)}
            disabled={cart.length === 0}
          >
            {tr("Order clear karein")}
          </Button>
        </div>

        <dl className="space-y-1 border-t pt-2 text-sm">
          <div className="flex justify-between">
            <dt>{tr("Subtotal")}</dt>
            <dd>{money(totals?.subtotalMinor ?? 0)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>
              <button
                type="button"
                onClick={() => setDiscountSheetOpen(true)}
                className="min-h-[32px] text-sm underline"
                disabled={cart.length === 0}
              >
                {discount ? `Discount: ${discount.label}` : tr("Add discount")}
              </button>
              {canManageDiscounts && (
                <button
                  type="button"
                  onClick={() => setDealSheetOpen(true)}
                  className="ml-2 min-h-[32px] text-xs underline"
                  disabled={cart.length === 0}
                >
                  {tr("Deals")}
                </button>
              )}
            </dt>
            <dd className={discount ? "text-destructive" : ""}>
              {discount ? `− ${money(discount.discountMinor)}` : "—"}
            </dd>
          </div>
          <details className="text-muted-foreground">
            <summary className="cursor-pointer text-xs">{tr("Tafseel (tax, service, rounding)")}</summary>
            <div className="mt-1 space-y-1">
              {(settings.taxMode === "exclusive" || (totals?.taxMinor ?? 0) > 0) && (
                <div className="flex justify-between">
                  <dt>Tax ({settings.taxMode})</dt>
                  <dd>{money(totals?.taxMinor ?? 0)}</dd>
                </div>
              )}
              {(totals?.serviceChargeMinor ?? 0) > 0 && (
                <div className="flex justify-between">
                  <dt>Service</dt>
                  <dd>{money(totals?.serviceChargeMinor ?? 0)}</dd>
                </div>
              )}
              {(totals?.roundingMinor ?? 0) !== 0 && (
                <div className="flex justify-between">
                  <dt>Rounding</dt>
                  <dd>{money(totals?.roundingMinor ?? 0)}</dd>
                </div>
              )}
            </div>
          </details>
          <div className="flex items-center justify-between border-t pt-2 font-heading text-xl font-semibold">
            <dt>{tr("Total")}</dt>
            <dd>{money(totals?.totalMinor ?? 0)}</dd>
          </div>
        </dl>

        {flash && (
          <p
            role="status"
            className={`rounded-md p-2 text-sm ${
              flash.kind === "ok" ? "bg-secondary text-secondary-foreground" : "bg-destructive/10 text-destructive"
            }`}
          >
            {flash.text}
          </p>
        )}

        <Button
          type="button"
          onClick={() => void submitOrder()}
          disabled={cart.length === 0 || submitting}
          className="mb-[env(safe-area-inset-bottom)] min-h-[52px] w-full lg:mb-0"
        >
          {submitting ? tr("Saving…") : online ? tr("Send to kitchen") : tr("Queue offline order")}
        </Button>
      </aside>

      {billOpen && tableId && (
        <TableBillSheet
          tableId={tableId}
          tableLabel={tableState.find((table) => table.id === tableId)?.label ?? tr("Table")}
          currencyCode={settings.currencyCode}
          currencySymbol={settings.currencySymbol}
          currencyExponent={settings.currencyExponent}
          displayDecimals={settings.displayDecimals}
          methods={paymentMethods}
          onAddon={(parentOrderId, round) => {
            setAddon({ parentOrderId, round, tableId });
            setBillOpen(false);
            setFlash({ kind: "ok", text: `Add-on ${round} started` });
          }}
          onClose={() => setBillOpen(false)}
        />
      )}

      {discountSheetOpen && (
        <DiscountSheet
          subtotalMinor={subtotalCap}
          currencyCode={settings.currencyCode}
          currencySymbol={settings.currencySymbol}
          currencyExponent={settings.currencyExponent}
          displayDecimals={settings.displayDecimals}
          canManage={canManageDiscounts}
          applied={discount}
          onClose={() => setDiscountSheetOpen(false)}
          onApply={(next) => {
            setDiscount(next);
            setDiscountSheetOpen(false);
          }}
        />
      )}

      {dealSheetOpen && (
        <DealSheet
          lines={cart.map((line) => ({
            itemId: line.item.id,
            qty: Math.max(1, Math.round(line.quantityMilli / 1000)),
            unitPriceMinor: menu.pricing.find((row) => row.itemId === line.item.id)?.basePriceMinor ?? line.item.priceMinor,
          }))}
          currencyCode={settings.currencyCode}
          currencySymbol={settings.currencySymbol}
          currencyExponent={settings.currencyExponent}
          displayDecimals={settings.displayDecimals}
          onClose={() => setDealSheetOpen(false)}
          onApply={(deal) => setDiscount({ type: "deal", dealId: deal.dealId, label: deal.label, discountMinor: deal.discountMinor })}
        />
      )}

      {pendingOrder && (
        <PaymentSheet
          orderId={pendingOrder.orderId}
          orderNumber={pendingOrder.orderNumber}
          totalMinor={pendingOrder.totalMinor}
          paidMinor={0}
          methods={paymentMethods}
          currencyCode={settings.currencyCode}
          currencySymbol={settings.currencySymbol}
          currencyExponent={settings.currencyExponent}
          displayDecimals={settings.displayDecimals}
          onClose={() => setPendingOrder(null)}
          onSettled={(changeMinor) => {
            setFlash({
              kind: "ok",
              text: `Order #${pendingOrder.orderNumber} paid${changeMinor > 0 ? ` · change ${money(changeMinor)}` : ""}`,
            });
          }}
        />
      )}

      {modifierSheetItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${modifierSheetItem.name} options`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-lg bg-card p-4 sm:rounded-lg">
            <h3 className="font-heading text-base font-semibold">{modifierSheetItem.name}</h3>
            <div className="mt-3 space-y-3">
              {modifierGroups.map((group) => (
                <fieldset key={group.id} className="space-y-1">
                  <legend className="text-sm font-medium">
                    {group.name}
                    {group.isRequired && <span className="text-destructive"> *</span>}
                  </legend>
                  {group.options.map((option) => {
                    const selected = (selectedOptions[group.id] ?? []).includes(option.id);
                    return (
                      <label
                        key={option.id}
                        className="flex min-h-[44px] items-center gap-2 rounded-md border px-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          className="h-5 w-5"
                          checked={selected}
                          onChange={(event) => {
                            setSelectedOptions((previous) => {
                              const current = previous[group.id] ?? [];
                              const next = event.target.checked
                                ? [...current, option.id].slice(0, group.maxSelect)
                                : current.filter((id) => id !== option.id);
                              return { ...previous, [group.id]: next };
                            });
                          }}
                        />
                        <span className="flex-1">{option.name}</span>
                        {option.priceDeltaMinor > 0 && (
                          <span className="text-muted-foreground">
                            +{money(option.priceDeltaMinor)}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px] flex-1"
                onClick={() => {
                  setModifierSheetItem(null);
                  setSelectedOptions({});
                }}
              >
                Cancel
              </Button>
              <Button type="button" className="min-h-[44px] flex-1" onClick={confirmModifiers}>
                Add to cart
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

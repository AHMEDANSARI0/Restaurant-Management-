"use client";

import { useTr } from "@/lib/i18n/client";

import { useState } from "react";
import { formatMoney } from "@restaurant/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MANUAL_DISCOUNT_ERRORS,
  isValidCodeFormat,
  manualDiscountMinor,
  normalizeCode,
  parseDiscountValue,
} from "@/lib/discounts/math";

export type AppliedDiscount =
  | { type: "coupon"; code: string; label: string; discountMinor: number }
  /** Phase 58 — deal/consom; discount server ne di thi, yahan sirf dikh rahi hai. */
  | { type: "deal"; dealId: string; label: string; discountMinor: number }
  | { type: "manual"; label: string; discountMinor: number; valueType: "percent" | "amount"; value: number; reason: string };

type Props = {
  subtotalMinor: number;
  currencyCode: string;
  currencySymbol: string;
  currencyExponent: number;
  displayDecimals: number;
  canManage: boolean;
  applied: AppliedDiscount | null;
  onClose: () => void;
  onApply: (discount: AppliedDiscount | null) => void;
};

const REASON_TEXT: Record<string, string> = {
  unknown_code: "Ye code mojood nahi.",
  inactive: "Ye code band kar diya gaya hai.",
  not_started: "Ye code abhi shuru nahi hua.",
  expired: "Ye code ki date khatam ho chuki hai.",
  used_up: "Ye code apni limit tak use ho chuka hai.",
  minimum_order: "Is code ke liye order ka amount kam hai.",
  no_discount: "Is order par ye code koi discount nahi deta.",
  code_required: "Code likhein.",
};

export function DiscountSheet({
  subtotalMinor,
  currencyCode,
  currencySymbol,
  currencyExponent,
  displayDecimals,
  canManage,
  applied,
  onClose,
  onApply,
}: Props) {
  const tr = useTr();
  const money = (minor: number) =>
    formatMoney(minor, {
      currency: {
        code: currencyCode as "PKR",
        exponent: currencyExponent,
        symbol: currencySymbol,
        displayDecimals,
      },
      displayDecimals,
      locale: "en-PK",
    });

  const [tab, setTab] = useState<"coupon" | "manual">(
    applied?.type === "manual" ? "manual" : "coupon",
  );
  const [code, setCode] = useState(applied?.type === "coupon" ? applied.code : "");
  const [couponPreview, setCouponPreview] = useState<AppliedDiscount | null>(
    applied?.type === "coupon" ? applied : null,
  );
  const [manualMode, setManualMode] = useState<"percent" | "amount">("percent");
  const [manualText, setManualText] = useState("");
  const [reason, setReason] = useState(applied?.type === "manual" ? applied.reason : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function checkCode() {
    setError(null);
    setCouponPreview(null);

    if (!isValidCodeFormat(code)) {
      setError(tr("Code 2 se 32 characters ka hona chahiye (A-Z, 0-9, - _)."));
      return;
    }

    setBusy(true);
    const response = await fetch("/api/pos/discounts/validate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: normalizeCode(code), subtotalMinor }),
    });
    setBusy(false);

    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      code?: string;
      name?: string;
      label?: string;
      discountMinute?: number;
      discount_minor?: number;
      discountMinor?: number;
    };

    if (!response.ok || body.ok === false) {
      setError(tr(REASON_TEXT[body.error ?? "unknown_code"] ?? "Ye code apply nahi ho saka."));
      return;
    }

    setCouponPreview({
      type: "coupon",
      code: body.code ?? normalizeCode(code),
      label: body.label ?? body.name ?? normalizeCode(code),
      discountMinor: Number(body.discountMinor ?? body.discount_minor ?? 0),
    });
  }

  function applyCoupon() {
    if (!couponPreview) {
      setError(tr("Pehle code check karein."));
      return;
    }
    onApply(couponPreview);
  }

  function applyManual() {
    setError(null);

    const value = parseDiscountValue(manualText);
    if (value === null) {
      setError(tr("Value sahi number nahi hai."));
      return;
    }
    if (reason.trim().length < 3) {
      setError(tr(MANUAL_DISCOUNT_ERRORS.reason_required));
      return;
    }

    const decision = manualDiscountMinor({
      kind: manualMode,
      value,
      subtotalMinor,
      exponent: currencyExponent,
    });

    if (!decision.ok) {
      setError(tr(MANUAL_DISCOUNT_ERRORS[decision.error]));
      return;
    }

    onApply({
      type: "manual",
      label: `${decision.label} · ${reason.trim()}`,
      discountMinor: decision.discountMinor,
      valueType: manualMode,
      value,
      reason: reason.trim(),
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Order discount"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-lg bg-card p-4 sm:rounded-lg">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-base font-semibold">Discount</h2>
          <button type="button" onClick={onClose} className="min-h-[44px] px-3 text-sm underline">
            Close
          </button>
        </div>

        <p className="mt-1 text-sm text-muted-foreground">Subtotal: {money(subtotalMinor)}</p>

        {applied && (
          <div className="mt-3 flex items-center justify-between rounded-md bg-secondary p-2 text-sm">
            <span>
              {applied.label} · <strong>{money(applied.discountMinor)}</strong>
            </span>
            <button
              type="button"
              className="min-h-[44px] px-2 text-sm underline"
              onClick={() => {
                onApply(null);
                setCouponPreview(null);
                setManualText("");
                setReason("");
              }}
            >
              Remove
            </button>
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTab("coupon")}
            aria-pressed={tab === "coupon"}
            className={`min-h-[44px] rounded-md border px-2 text-sm ${
              tab === "coupon" ? "bg-primary text-primary-foreground" : "bg-card"
            }`}
          >
            Coupon code
          </button>
          <button
            type="button"
            onClick={() => setTab("manual")}
            aria-pressed={tab === "manual"}
            className={`min-h-[44px] rounded-md border px-2 text-sm ${
              tab === "manual" ? "bg-primary text-primary-foreground" : "bg-card"
            }`}
          >
            Manual
          </button>
        </div>

        {tab === "coupon" ? (
          <div className="mt-3 space-y-2">
            <Label htmlFor="coupon">Code</Label>
            <div className="flex gap-2">
              <Input
                id="coupon"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="EID10"
                className="flex-1"
              />
              <Button type="button" variant="outline" className="min-h-[44px]" onClick={() => void checkCode()} disabled={busy}>
                Check
              </Button>
            </div>

            {couponPreview && (
              <p className="rounded-md bg-secondary p-2 text-sm">
                {couponPreview.label} → <strong>{money(couponPreview.discountMinor)}</strong> off
              </p>
            )}

            <Button type="button" className="min-h-[48px] w-full" onClick={applyCoupon} disabled={!couponPreview}>
              Apply coupon
            </Button>
          </div>
        ) : canManage ? (
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {(["percent", "amount"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setManualMode(mode)}
                  aria-pressed={manualMode === mode}
                  className={`min-h-[44px] rounded-md border px-2 text-sm ${
                    manualMode === mode ? "bg-primary text-primary-foreground" : "bg-card"
                  }`}
                >
                  {mode === "percent" ? "Percent %" : "Amount"}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="manualValue">{manualMode === "percent" ? "Percentage" : "Amount"}</Label>
              <Input
                id="manualValue"
                inputMode="decimal"
                value={manualText}
                onChange={(event) => setManualText(event.target.value)}
                placeholder={manualMode === "percent" ? "10" : "250"}
              />
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="reason">Reason (manager)</Label>
              <Input
                id="reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={200}
                placeholder="Regular customer / staff meal"
              />
            </div>

            <Button type="button" className="min-h-[48px] w-full" onClick={applyManual}>
              Apply manual discount
            </Button>
          </div>
        ) : (
          <p className="mt-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {tr("Manual discount sirf manager ya owner de sakta hai. Is device par coupon code use karein.")}
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

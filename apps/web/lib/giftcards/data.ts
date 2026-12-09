import { createAdminClient } from "@/lib/supabase/admin";
import { error as logError } from "@/lib/logger";
import {
  checkRedeem,
  hashGiftCardCode,
  last4,
  maskGiftCardCode,
  type GiftCardState,
} from "@/lib/giftcards/code";

/**
 * Phase 58 — gift cards ka DB hissa.
 *
 * Code ka sirf hash DB mein jata hai; screen par ek dafa plain code dikhta hai
 * (print/physical card ke liye). Sab paisa `issue_gift_card` / `redeem_gift_card`
 * RPC se chalta hai — yani server par, aur append-only ledger ke sath.
 */

export type GiftCardListRow = {
  id: string;
  masked: string;
  balanceMinor: number;
  initialMinor: number;
  isActive: boolean;
  expiresOn: string | null;
  issuedAt: string;
  note: string | null;
};

export async function issueGiftCard(input: {
  tenantId: string;
  code: string;
  amountMinor: number;
  expiresOn?: string | null;
  note?: string | null;
  issuedBy?: string | null;
}): Promise<{ ok: true; id: string; balanceMinor: number } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const codeHash = await hashGiftCardCode(input.code);

  const { data, error } = await admin.rpc("issue_gift_card", {
    p_payload: {
      tenant_id: input.tenantId,
      code_hash: codeHash,
      code_last4: last4(input.code),
      amount_minor: input.amountMinor,
      expires_on: input.expiresOn ?? null,
      note: input.note ?? null,
      issued_by: input.issuedBy ?? null,
    },
  });

  if (error) {
    logError("giftcard.issue_failed", { message: error.message });
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  return {
    ok: true,
    id: (row as { gift_card_id: string }).gift_card_id,
    balanceMinor: Number((row as { balance_minor: number }).balance_minor),
  };
}

export async function giftCardBalance(
  tenantId: string,
  code: string,
): Promise<(GiftCardState & { id: string; masked: string; last4: string }) | null> {
  const admin = createAdminClient();
  const codeHash = await hashGiftCardCode(code);

  const { data } = await admin.rpc("gift_card_balance", { p_tenant: tenantId, p_code_hash: codeHash });
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  const typed = row as {
    gift_card_id: string;
    balance_minor: number;
    is_active: boolean;
    expires_on: string | null;
    code_last4: string;
  };

  return {
    id: typed.gift_card_id,
    balanceMinor: Number(typed.balance_minor),
    initialMinor: 0,
    isActive: Boolean(typed.is_active),
    expiresOn: typed.expires_on,
    masked: maskGiftCardCode(`0000${typed.code_last4}`),
    last4: typed.code_last4,
  };
}

/** Card se order ki payment — balance check + RPC. */
export async function redeemGiftCard(input: {
  tenantId: string;
  code: string;
  orderId: string;
  amountMinor: number;
  clientPaymentId: string;
  dueMinor: number;
  receivedBy?: string | null;
}): Promise<
  | { ok: true; paymentId: string; amountMinor: number; balanceAfterMinor: number; idempotent: boolean }
  | { ok: false; error: string; balanceMinor?: number }
> {
  const card = await giftCardBalance(input.tenantId, input.code);
  if (!card) return { ok: false, error: "not_found" };

  const decision = checkRedeem({
    card,
    dueMinor: input.dueMinor,
    requestedMinor: input.amountMinor,
  });

  if (!decision.ok) return { ok: false, error: decision.reason, balanceMinor: card.balanceMinor };

  const admin = createAdminClient();
  const codeHash = await hashGiftCardCode(input.code);

  const { data, error } = await admin.rpc("redeem_gift_card", {
    p_payload: {
      tenant_id: input.tenantId,
      code_hash: codeHash,
      order_id: input.orderId,
      amount_minor: decision.amountMinor,
      client_payment_id: input.clientPaymentId,
      received_by: input.receivedBy ?? null,
    },
  });

  if (error) {
    logError("giftcard.redeem_failed", { message: error.message });
    const mapped = error.message.includes("balance")
      ? "insufficient_balance"
      : error.message.includes("expired")
        ? "expired"
        : error.message.includes("not active")
          ? "inactive"
          : "redeem_failed";
    return { ok: false, error: mapped, balanceMinor: card.balanceMinor };
  }

  const row = (Array.isArray(data) ? data[0] : data) as {
    payment_id: string;
    amount_minor: number;
    balance_after_minor: number;
    idempotent: boolean;
  };

  return {
    ok: true,
    paymentId: row.payment_id,
    amountMinor: Number(row.amount_minor),
    balanceAfterMinor: Number(row.balance_after_minor),
    idempotent: Boolean(row.idempotent),
  };
}

export async function listGiftCards(tenantId: string, limit = 100): Promise<GiftCardListRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("gift_cards")
    .select("id, code_last4, initial_minor, balance_minor, is_active, expires_on, issued_at, note")
    .eq("tenant_id", tenantId)
    .order("issued_at", { ascending: false })
    .limit(limit);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    masked: `••••-••••-••••-${row.code_last4 as string}`,
    balanceMinor: Number(row.balance_minor),
    initialMinor: Number(row.initial_minor),
    isActive: Boolean(row.is_active),
    expiresOn: (row.expires_on as string | null) ?? null,
    issuedAt: row.issued_at as string,
    note: (row.note as string | null) ?? null,
  }));
}

export async function giftCardTxns(tenantId: string, giftCardId: string, limit = 20) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("gift_card_txns")
    .select("id, kind, amount_minor, balance_after_minor, order_id, created_at")
    .eq("tenant_id", tenantId)
    .eq("gift_card_id", giftCardId)
    .order("created_at", { ascending: false })
    .limit(limit);

  return data ?? [];
}

/** Dashboard ke liye: kitne cards, kitna balance baqi (liability). */
export async function giftCardSummary(tenantId: string): Promise<{ cards: number; outstandingMinor: number; active: number }> {
  const admin = createAdminClient();
  const { data } = await admin.from("gift_cards").select("balance_minor, is_active").eq("tenant_id", tenantId);

  const rows = data ?? [];
  return {
    cards: rows.length,
    outstandingMinor: rows.reduce((sum, row) => sum + Number(row.balance_minor ?? 0), 0),
    active: rows.filter((row) => Boolean(row.is_active)).length,
  };
}

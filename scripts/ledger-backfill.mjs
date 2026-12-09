#!/usr/bin/env node
/**
 * ledger-backfill.mjs — Phase 55: purane orders / refunds / kharche ledger mein.
 *
 * Kyun: 0057 migration ke baad ledger khaali tha. Jo dukaan pehle se chal rahi hai
 * uske purane din bhi journal mein chahiye — warna P&L aur daybook adhoore lagte hain.
 *
 * Aprika tarteeb:
 *   1. `--dry-run` (default) — sirf gin kar batata hai, kuch nahi likhta.
 *   2. `--apply` — likhta hai. Har entry ka source_id = asli row ka id, is liye
 *      dobara chalane par duplicate nahi bante (post_journal idempotent hai).
 *
 * Chalane ka tarika (project root se):
 *   node scripts/ledger-backfill.mjs --dry-run
 *   node scripts/ledger-backfill.mjs --apply --from 2026-01-01 --to 2026-11-30
 *   node scripts/ledger-backfill.mjs --apply --tenant <uuid>
 *
 * Environment: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 * (ya apps/web/.env.local se khud padh leta hai)
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// ---------- chart of accounts (0057 ke codes) ----------
const CODE = {
  cash: "1000",
  bank: "1010",
  receivable: "1100",
  payable: "2000",
  taxPayable: "2100",
  tipsPayable: "2200",
  sales: "4000",
  serviceIncome: "4010",
  discounts: "4900",
  refunds: "4910",
  expenses: "5100",
  rounding: "5200",
};

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const APPLY = flag("apply");
const FROM = value("from", null);
const TO = value("to", null);
const TENANT = value("tenant", null);
const PAGE = 500;

async function loadEnv() {
  const candidates = [
    join(process.cwd(), "apps", "web", ".env.local"),
    join(process.cwd(), ".env.local"),
  ];
  const env = { ...process.env };
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const text = await readFile(file, "utf8");
    for (const line of text.split("\n")) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const key = match[1];
      if (env[key]) continue;
      env[key] = match[2].replace(/^["']|["']$/g, "");
    }
    break;
  }
  return {
    url: env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    key: env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_KEY ?? "",
  };
}

function line(code, debitMinor = 0, creditMinor = 0, memo = null) {
  return { code, debit_minor: debitMinor, credit_minor: creditMinor, memo };
}

function sum(lines) {
  return lines.reduce(
    (acc, row) => ({ debit: acc.debit + row.debit_minor, credit: acc.credit + row.credit_minor }),
    { debit: 0, credit: 0 },
  );
}

function balanced(lines) {
  const { debit, credit } = sum(lines);
  return debit === credit && debit > 0;
}

/**
 * Order -> sale entry. Billing engine ke wahi rules jo app mein hain:
 * debit paid amount (cash/bank) ya receivable, credit sales/service/tax/tip,
 * discount aur rounding apni line par.
 */
export function saleLines(order) {
  const total = Number(order.total_minor ?? 0);
  const subtotal = Number(order.subtotal_minor ?? 0);
  const discount = Number(order.discount_minor ?? 0);
  const service = Number(order.service_charge_minor ?? 0);
  const tax = Number(order.tax_minor ?? 0);
  const tip = Number(order.tip_minor ?? 0);
  const rounding = Number(order.rounding_minor ?? 0);

  const cashPaid = Number(order.paid_cash_minor ?? 0);
  const bankPaid = Number(order.paid_bank_minor ?? 0);
  const paid = cashPaid + bankPaid;

  // overpayment (change) kabhi ledger mein nahi jata — sirf total tak
  const settled = Math.min(paid, total);
  const cashPart = Math.min(cashPaid, settled);
  const bankPart = Math.min(bankPaid, settled - cashPart);

  const lines = [
    cashPart > 0 ? line(CODE.cash, cashPart, 0, "backfill: cash received") : null,
    bankPart > 0 ? line(CODE.bank, bankPart, 0, "backfill: card/wallet received") : null,
    settled < total ? line(CODE.receivable, total - settled, 0, "backfill: udhaar") : null,
    discount > 0 ? line(CODE.discounts, discount, 0, "backfill: discount") : null,
    line(CODE.sales, 0, subtotal, "backfill: sales"),
    service > 0 ? line(CODE.serviceIncome, 0, service, "backfill: service") : null,
    tax > 0 ? line(CODE.taxPayable, 0, tax, "backfill: tax") : null,
    tip > 0 ? line(CODE.tipsPayable, 0, tip, "backfill: tip") : null,
    rounding > 0 ? line(CODE.rounding, 0, rounding, "backfill: rounding") : null,
    rounding < 0 ? line(CODE.rounding, -rounding, 0, "backfill: rounding loss") : null,
  ].filter(Boolean);

  return balanced(lines) ? lines : null;
}

export function refundLines(refund) {
  const amount = Number(refund.amount_minor ?? 0);
  if (amount <= 0) return null;
  const lines = [
    line(CODE.refunds, amount, 0, "backfill: refund"),
    line(refund.method_code === "cash" ? CODE.cash : CODE.bank, 0, amount, "backfill: refund paid"),
  ];
  return balanced(lines) ? lines : null;
}

export function expenseLines(expense) {
  const amount = Number(expense.amount_minor ?? 0);
  if (amount <= 0) return null;
  const credit =
    expense.paid_via === "cash" ? CODE.cash : expense.paid_via === "bank" ? CODE.bank : CODE.payable;
  const lines = [
    line(CODE.expenses, amount, 0, `backfill: ${expense.category ?? "expense"}`),
    line(credit, 0, amount, "backfill: paid"),
  ];
  return balanced(lines) ? lines : null;
}

async function main() {
  const env = await loadEnv();
  if (!env.url || !env.key) {
    console.error("\n  FAIL  SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY nahi mile (apps/web/.env.local).\n");
    process.exit(1);
  }

  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(env.url, env.key, { auth: { persistSession: false } });

  console.log(`\nledger backfill → ${APPLY ? "APPLY" : "dry run"}${FROM ? ` · from ${FROM}` : ""}${TO ? ` · to ${TO}` : ""}\n`);

  let tenants = [];
  if (TENANT) {
    tenants = [{ id: TENANT }];
  } else {
    const { data, error } = await db.from("tenants").select("id, slug").eq("is_demo", false);
    if (error) {
      console.error("tenants nahi padh sakay:", error.message);
      process.exit(1);
    }
    tenants = data ?? [];
  }

  const totals = { orders: 0, refunds: 0, expenses: 0, skipped: 0, posted: 0 };

  for (const tenant of tenants) {
    const { data: accounts, error: accountError } = await db
      .from("ledger_accounts")
      .select("code, name, kind")
      .eq("tenant_id", tenant.id);
    if (accountError) {
      console.error(`${tenant.id}: ledger_accounts nahi mile — pehle 0057 chalayein`);
      continue;
    }

    if ((accounts ?? []).length === 0) {
      const chart = [
        [CODE.cash, "Cash in drawer", "asset"],
        [CODE.bank, "Bank", "asset"],
        [CODE.receivable, "Receivable", "asset"],
        [CODE.payable, "Payable", "liability"],
        [CODE.taxPayable, "Tax payable", "liability"],
        [CODE.tipsPayable, "Tips payable", "liability"],
        [CODE.sales, "Sales", "income"],
        [CODE.serviceIncome, "Service charge", "income"],
        [CODE.discounts, "Discounts", "expense"],
        [CODE.refunds, "Refunds", "expense"],
        [CODE.expenses, "Expenses", "expense"],
        [CODE.rounding, "Rounding", "expense"],
      ].map(([code, name, kind]) => ({ tenant_id: tenant.id, code, name, kind }));
      if (APPLY) {
        const { error } = await db.from("ledger_accounts").upsert(chart, {
          onConflict: "tenant_id,code",
          ignoreDuplicates: true,
        });
        if (error) {
          console.error(`${tenant.id}: chart of accounts nahi bana — ${error.message}`);
          continue;
        }
      }
      console.log(`  chart of accounts: ${chart.length} accounts ${APPLY ? "banaye" : "banenge"}`);
    }

    // ---- sale entries ----
    let from = 0;
    for (;;) {
      let query = db
        .from("orders")
        .select("id, business_date, total_minor, subtotal_minor, discount_minor, service_charge_minor, tax_minor, tip_minor, rounding_minor, status, is_training")
        .eq("tenant_id", tenant.id)
        .eq("is_training", false)
        .neq("status", "voided")
        .order("business_date", { ascending: true })
        .range(from, from + PAGE - 1);
      if (FROM) query = query.gte("business_date", FROM);
      if (TO) query = query.lte("business_date", TO);

      const { data: orders, error } = await query;
      if (error) {
        console.error(`${tenant.id}: orders nahi padh sakay — ${error.message}`);
        break;
      }
      if (!orders || orders.length === 0) break;

      for (const order of orders) {
        totals.orders += 1;
        const { data: paidRows } = await db
          .from("order_payments")
          .select("amount_minor, method_code")
          .eq("tenant_id", tenant.id)
          .eq("order_id", order.id)
          .eq("status", "captured");
        const paidCash = (paidRows ?? [])
          .filter((row) => row.method_code === "cash")
          .reduce((acc, row) => acc + Number(row.amount_minor ?? 0), 0);
        const paidBank = (paidRows ?? [])
          .filter((row) => row.method_code !== "cash")
          .reduce((acc, row) => acc + Number(row.amount_minor ?? 0), 0);

        const lines = saleLines({ ...order, paid_cash_minor: paidCash, paid_bank_minor: paidBank });
        if (!lines) {
          totals.skipped += 1;
          continue;
        }
        if (!APPLY) continue;

        const { error: postError } = await db.rpc("post_journal", {
          p_entry: {
            tenant_id: tenant.id,
            branch_id: null,
            entry_date: order.business_date,
            source: "sale",
            source_id: order.id,
            memo: "backfill: sale",
            lines,
          },
        });
        if (postError) {
          totals.skipped += 1;
          console.error(`  order ${order.id}: ${postError.message}`);
        } else {
          totals.posted += 1;
        }
      }

      if (orders.length < PAGE) break;
      from += PAGE;
    }

    // ---- refunds ----
    let refundFrom = 0;
    for (;;) {
      let query = db
        .from("refunds")
        .select("id, amount_minor, method_code, created_at")
        .eq("tenant_id", tenant.id)
        .eq("status", "completed")
        .order("created_at", { ascending: true })
        .range(refundFrom, refundFrom + PAGE - 1);
      if (FROM) query = query.gte("created_at", `${FROM}T00:00:00Z`);
      if (TO) query = query.lte("created_at", `${TO}T23:59:59Z`);

      const { data: refunds } = await query;
      if (!refunds || refunds.length === 0) break;

      for (const refund of refunds) {
        totals.refunds += 1;
        const lines = refundLines(refund);
        if (!lines || !APPLY) continue;
        const entryDate = String(refund.created_at).slice(0, 10);
        const { error } = await db.rpc("post_journal", {
          p_entry: {
            tenant_id: tenant.id,
            entry_date: entryDate,
            source: "refund",
            source_id: refund.id,
            memo: "backfill: refund",
            lines,
          },
        });
        if (error) totals.skipped += 1;
        else totals.posted += 1;
      }

      if (refunds.length < PAGE) break;
      refundFrom += PAGE;
    }

    // ---- expenses ----
    const { data: expenses } = await db
      .from("expenses")
      .select("id, amount_minor, paid_via, category, spent_on")
      .eq("tenant_id", tenant.id)
      .eq("status", "posted");

    for (const expense of expenses ?? []) {
      totals.expenses += 1;
      const lines = expenseLines(expense);
      if (!lines || !APPLY) continue;
      const { error } = await db.rpc("post_journal", {
        p_entry: {
          tenant_id: tenant.id,
          entry_date: expense.spent_on,
          source: "expense",
          source_id: expense.id,
          memo: `backfill: ${expense.category}`,
          lines,
        },
      });
      if (error) totals.skipped += 1;
      else totals.posted += 1;
    }
  }

  console.log(`\n  orders    : ${totals.orders}`);
  console.log(`  refunds   : ${totals.refunds}`);
  console.log(`  expenses  : ${totals.expenses}`);
  console.log(`  posted    : ${totals.posted}${APPLY ? "" : " (dry run — kuch nahi likha)"}`);
  console.log(`  skipped   : ${totals.skipped} (unbalanced ya error)\n`);
  if (!APPLY) console.log("  Asli likhne ke liye: node scripts/ledger-backfill.mjs --apply\n");
}

if (process.argv[1] && process.argv[1].endsWith("ledger-backfill.mjs")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

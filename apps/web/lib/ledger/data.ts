import { createAdminClient } from "@/lib/supabase/admin";
import { CHART } from "@/lib/ledger/accounts";
import type { JournalEntryInput } from "@/lib/ledger/post";
import { assertBalanced } from "@/lib/ledger/post";

/**
 * Phase 54 — ledger ka data layer. Likhna sirf server se (service role), aur DB khud
 * balance + append-only lagata hai. Yahan koi hisaab dobara nahi banaya jata.
 */

export type PostResult = { entryId: string; created: boolean };

/** Tenant ke accounts ek dafa ban jate hain (chart of accounts fixed hai). */
export async function ensureChartOfAccounts(tenantId: string): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.from("ledger_accounts").upsert(
    CHART.map((account) => ({
      tenant_id: tenantId,
      code: account.code,
      name: account.name,
      kind: account.kind,
    })),
    { onConflict: "tenant_id,code", ignoreDuplicates: true },
  );
  if (error) throw new Error(error.message);
}

export async function postEntry(input: {
  tenantId: string;
  branchId: string | null;
  actor: string | null;
  entry: JournalEntryInput;
}): Promise<PostResult> {
  assertBalanced(input.entry.lines);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("post_journal", {
    p_entry: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      entry_date: input.entry.entryDate,
      source: input.entry.source,
      source_id: input.entry.sourceId,
      memo: input.entry.memo ?? null,
      created_by: input.actor,
      lines: input.entry.lines.map((line) => ({
        code: line.code,
        debit_minor: line.debitMinor ?? 0,
        credit_minor: line.creditMinor ?? 0,
        memo: line.memo ?? null,
      })),
    },
  });

  if (error) throw new Error(error.message);
  const payload = (data ?? {}) as { entry_id?: string; created?: boolean };
  return { entryId: String(payload.entry_id ?? ""), created: Boolean(payload.created) };
}

export type DaybookLine = {
  code: string;
  accountName: string;
  debitMinor: number;
  creditMinor: number;
  memo: string | null;
};

export type DaybookEntry = {
  id: string;
  entryDate: string;
  source: string;
  sourceId: string | null;
  memo: string | null;
  createdAt: string;
  lines: DaybookLine[];
};

export async function loadDaybook(input: {
  tenantId: string;
  from: string;
  to: string;
  limit?: number;
}): Promise<DaybookEntry[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("journal_entries")
    .select("id, entry_date, source, source_id, memo, created_at")
    .eq("tenant_id", input.tenantId)
    .gte("entry_date", input.from)
    .lte("entry_date", input.to)
    .order("entry_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(Math.min(500, Math.max(10, input.limit ?? 100)));

  if (error) throw new Error(error.message);
  const entries = (data ?? []) as {
    id: string;
    entry_date: string;
    source: string;
    source_id: string | null;
    memo: string | null;
    created_at: string;
  }[];
  if (entries.length === 0) return [];

  const { data: lines, error: lineError } = await admin
    .from("journal_lines")
    .select("entry_id, debit_minor, credit_minor, memo, account_id, line_no")
    .eq("tenant_id", input.tenantId)
    .in(
      "entry_id",
      entries.map((entry) => entry.id),
    )
    .order("line_no", { ascending: true });

  if (lineError) throw new Error(lineError.message);

  const { data: accounts } = await admin
    .from("ledger_accounts")
    .select("id, code, name")
    .eq("tenant_id", input.tenantId);

  const accountMap = new Map(
    ((accounts ?? []) as { id: string; code: string; name: string }[]).map((account) => [
      account.id,
      account,
    ]),
  );

  const linesByEntry = new Map<string, DaybookLine[]>();
  for (const row of (lines ?? []) as {
    entry_id: string;
    debit_minor: number;
    credit_minor: number;
    memo: string | null;
    account_id: string;
  }[]) {
    const account = accountMap.get(row.account_id);
    const list = linesByEntry.get(row.entry_id) ?? [];
    list.push({
      code: account?.code ?? "????",
      accountName: account?.name ?? "—",
      debitMinor: Number(row.debit_minor),
      creditMinor: Number(row.credit_minor),
      memo: row.memo,
    });
    linesByEntry.set(row.entry_id, list);
  }

  return entries.map((entry) => ({
    id: entry.id,
    entryDate: entry.entry_date,
    source: entry.source,
    sourceId: entry.source_id,
    memo: entry.memo,
    createdAt: entry.created_at,
    lines: linesByEntry.get(entry.id) ?? [],
  }));
}

export type TrialBalanceRow = {
  code: string;
  name: string;
  kind: string;
  debitMinor: number;
  creditMinor: number;
  balanceMinor: number;
};

export async function loadTrialBalance(input: {
  tenantId: string;
  from: string | null;
  to: string | null;
}): Promise<TrialBalanceRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ledger_trial_balance", {
    p_tenant: input.tenantId,
    p_from: input.from,
    p_to: input.to,
  });
  if (error) throw new Error(error.message);

  return ((data ?? []) as TrialBalanceRow[]).map((row) => ({
    code: row.code,
    name: row.name,
    kind: row.kind,
    debitMinor: Number(row.debitMinor),
    creditMinor: Number(row.creditMinor),
    balanceMinor: Number(row.balanceMinor),
  }));
}

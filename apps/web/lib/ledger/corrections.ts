import { createAdminClient } from "@/lib/supabase/admin";
import { assertBalanced, type JournalEntryInput } from "@/lib/ledger/post";

/**
 * Phase 55 — band din ki talaafi (correction).
 *
 * Qanoon: journal append-only hai. Band din ki ghalti "edit" nahi hoti — nayi
 * correction entry jati hai. Agar din band ho chuka hai to wo entry aaj ki date
 * par jati hai (memo mein asal din likha jata hai), warna usi din par.
 *
 * Is tarah purana Z report aur ledger dono apni jagah sach rehte hain.
 */

export type CorrectionResult = {
  entryId: string;
  created: boolean;
  moved: boolean;
  targetDate: string;
  postedDate: string;
};

export class CorrectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorrectionError";
  }
}

export async function postCorrection(input: {
  tenantId: string;
  branchId: string | null;
  actor: string | null;
  entry: JournalEntryInput;
}): Promise<CorrectionResult> {
  if (!input.entry.sourceId) {
    throw new CorrectionError("correction_source_id_required");
  }
  assertBalanced(input.entry.lines);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("post_correction", {
    p_entry: {
      tenant_id: input.tenantId,
      branch_id: input.branchId,
      entry_date: input.entry.entryDate,
      source: "correction",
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

  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    entryId: String(payload.entry_id ?? ""),
    created: payload.created === true,
    moved: payload.moved === true,
    targetDate: String(payload.target_date ?? input.entry.entryDate),
    postedDate: String(payload.posted_date ?? input.entry.entryDate),
  };
}

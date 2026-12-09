import { createAdminClient } from "@/lib/supabase/admin";
import { warn } from "@/lib/logger";
import { isSecurityEventKind, type SecurityEventKind } from "@/lib/security/event-kinds";
import { hashIpForEvent } from "@/lib/security/ip-hash";

/**
 * Phase 57 — security event likhna.
 *
 * Sirf `service_role` likhta hai (`record_security_event` RPC) — anon/authenticated
 * ke paas is table par koi insert policy nahi, is liye koi apna record jaa-ke
 * nahi bana sakta.
 *
 * Ye function **kabhi throw nahi karta**: agar event likhne mein masla ho to login
 * ya refund rukna nahi chahiye. Is liye fail par sirf warn.
 */

export type SecurityEventInput = {
  tenantId: string | null;
  branchId?: string | null;
  profileId?: string | null;
  kind: SecurityEventKind;
  detail?: Record<string, unknown>;
  ip?: string | null;
};

export async function logSecurityEvent(input: SecurityEventInput): Promise<void> {
  if (!isSecurityEventKind(input.kind)) {
    warn("security event: unknown kind", { kind: input.kind });
    return;
  }

  try {
    const admin = createAdminClient();
    const { error } = await admin.rpc("record_security_event", {
      p_event: {
        tenant_id: input.tenantId,
        branch_id: input.branchId ?? null,
        profile_id: input.profileId ?? null,
        kind: input.kind,
        detail: input.detail ?? {},
        ip_hash: hashIpForEvent(input.ip),
      },
    });

    if (error) {
      warn("security event write failed", { kind: input.kind, message: error.message });
    }
  } catch (err) {
    warn("security event write threw", {
      kind: input.kind,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Request headers se IP (proxy ke peeche pehla). */
export function ipFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? null;
  return headers.get("x-real-ip");
}

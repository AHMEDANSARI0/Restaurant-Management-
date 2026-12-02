import { createAdminClient } from "@/lib/supabase/admin";
import { error } from "@/lib/logger";

export interface AuditEntry {
  tenantId: string;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  const supabase = createAdminClient();
  const { error: dbError } = await supabase.from("audit_log").insert({
    tenant_id: entry.tenantId,
    actor_id: entry.actorId ?? null,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
    correlation_id: entry.correlationId ?? null,
  });
  if (dbError) {
    error("audit write failed", { action: entry.action, message: dbError.message });
  }
}

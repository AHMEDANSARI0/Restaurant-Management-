import { NextResponse } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { resolveAdminScope } from "@/lib/reports/access";
import { exportTenant } from "@/lib/platform/offboarding";
import { writeAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * 47.5 — owner apna poora data JSON mein le jata hai (backup / doosri jagah).
 * Sirf apne tenant ka data — tenant id session se aata hai, URL se nahi.
 */
export async function GET() {
  const limit = await enforceLimit("export_bundle", 5, 3600);
  if (!limit.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: limitHeaders(limit.retryAfterSeconds) });
  }

  const scope = await resolveAdminScope();
  if (!scope) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: {} });
  }

  const bundle = await exportTenant(scope.tenantId);
  if (!bundle) {
    return NextResponse.json({ error: "export_failed" }, { status: 500, headers: {} });
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "tenant.data_exported",
    entityType: "tenant",
    entityId: scope.tenantId,
  });

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(bundle, null, 2), {
    headers: {
      "retry-after": "0",
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="mera-data-${stamp}.json"`,
    },
  });
}

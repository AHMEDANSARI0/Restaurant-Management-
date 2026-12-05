import { NextResponse } from "next/server";
import { exportTenant } from "@/lib/platform/offboarding";
import { writeAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 47.5 — platform admin kisi tenant ka data export karta hai (support/legal ke liye). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });

  const bundle = await exportTenant(id);
  if (!bundle) return NextResponse.json({ error: "export_failed" }, { status: 500 });

  await writeAudit({
    tenantId: id,
    action: "tenant.data_exported",
    entityType: "tenant",
    entityId: id,
    after: { by: "platform" },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(bundle, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="tenant-${id.slice(0, 8)}-${stamp}.json"`,
    },
  });
}

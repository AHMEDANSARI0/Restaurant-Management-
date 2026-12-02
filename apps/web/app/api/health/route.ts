import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkEnv } from "@/lib/env-check";

export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  const issues = checkEnv();

  if (issues.length > 0) {
    return NextResponse.json(
      {
        status: "setup_incomplete",
        missing: issues.map((issue) => ({ key: issue.key, problem: issue.problem })),
        message: "Environment variables incomplete — `npm run setup` chalayein (details: docs ya README).",
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }

  try {
    const supabase = createAdminClient();
    const { error } = await supabase.from("tenants").select("id").limit(1);
    if (error) throw error;
    return NextResponse.json({
      status: "ok",
      version: process.env.npm_package_version ?? "0.1.0",
      latencyMs: Date.now() - started,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        message: err instanceof Error ? err.message : "database unreachable",
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}

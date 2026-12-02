import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// RLS tenant isolation matrix.
// Requires a running Supabase (local via `supabase start` or cloud) with migrations + seed applied.
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

const URL = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const DEMO_TENANT = "11111111-1111-1111-1111-111111111111";
const B_TENANT = "22222222-2222-2222-2222-222222222222";

async function createUser(email: string, tenantId: string, role: string): Promise<SupabaseClient> {
  const admin = createClient(URL, SERVICE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: "TestPass123!",
    email_confirm: true,
  });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  const { error: profileError } = await admin.from("profiles").insert({
    auth_user_id: data.user.id,
    tenant_id: tenantId,
    role,
    full_name: email,
  });
  if (profileError) throw new Error(`profile insert failed: ${profileError.message}`);

  const client = createClient(URL, ANON);
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password: "TestPass123!",
  });
  if (signInError) throw new Error(`signIn failed: ${signInError.message}`);
  return client;
}

describe.skipIf(!URL || !SERVICE)("RLS tenant isolation", () => {
  let demoClient: SupabaseClient;
  let bClient: SupabaseClient;

  beforeAll(async () => {
    demoClient = await createUser("demo-owner@test.local", DEMO_TENANT, "owner");
    bClient = await createUser("b-owner@test.local", B_TENANT, "owner");
  });

  it("tenant A can read its own branches", async () => {
    const { data, error } = await demoClient.from("branches").select("id, tenant_id");
    expect(error).toBeNull();
    expect(data?.length).toBeGreaterThan(0);
    expect(data?.every((r) => r.tenant_id === DEMO_TENANT)).toBe(true);
  });

  it("tenant A cannot read tenant B branches", async () => {
    const { data } = await demoClient.from("branches").select("id, tenant_id");
    expect(data?.some((r) => r.tenant_id === B_TENANT)).toBe(false);
  });

  it("tenant B cannot read tenant A branches", async () => {
    const { data } = await bClient.from("branches").select("id, tenant_id");
    expect(data?.some((r) => r.tenant_id === DEMO_TENANT)).toBe(false);
  });

  it("tenant A cannot insert a row for tenant B", async () => {
    const { error } = await demoClient.from("branches").insert({
      tenant_id: B_TENANT,
      name: "Injected Branch",
    });
    expect(error).not.toBeNull();
  });

  it("tenant A cannot update tenant B rows", async () => {
    const { data: bBranches } = await bClient.from("branches").select("id");
    const target = bBranches?.[0]?.id;
    if (!target) return;
    const { data } = await demoClient
      .from("branches")
      .update({ name: "Hacked" })
      .eq("id", target)
      .select("id");
    expect(data?.length ?? 0).toBe(0);
  });

  it("audit log is readable only by owner/manager of same tenant", async () => {
    const { data } = await demoClient.from("audit_log").select("id, tenant_id");
    expect(data?.every((r) => r.tenant_id === DEMO_TENANT)).toBe(true);
  });

  it("unauthenticated client cannot read tenant data", async () => {
    const anon = createClient(URL, ANON);
    const { data } = await anon.from("branches").select("id");
    expect(data ?? []).toHaveLength(0);
  });
});

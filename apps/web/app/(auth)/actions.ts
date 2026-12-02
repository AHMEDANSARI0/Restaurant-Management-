"use server";

import { redirect } from "next/navigation";
import { homeForRole } from "@/lib/auth/roles";
import { cookies, headers } from "next/headers";
import bcrypt from "bcryptjs";
import { loginSchema, pinLoginSchema } from "@restaurant/validators";
import { createServerClient_ } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/ratelimit";
import { signPinSession, PIN_SESSION_COOKIE } from "@/lib/session";
import { writeAudit } from "@/lib/audit";
import { DEFAULTS } from "@restaurant/config";
import { getCurrentTenant } from "@/lib/tenant";

export async function loginAction(formData: FormData): Promise<void> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) redirect("/login?error=invalid");

  const ip = (await headers()).get("x-forwarded-for") ?? "unknown";
  const rl = await rateLimit(`login:${ip}`, 10, 60);
  if (!rl.allowed) redirect("/login?error=rate-limited");

  const supabase = await createServerClient_();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) redirect("/login?error=invalid");

  redirect("/admin");
}

export async function pinLoginAction(formData: FormData): Promise<void> {
  const parsed = pinLoginSchema.safeParse({
    profileId: formData.get("profileId"),
    pin: formData.get("pin"),
    branchId: formData.get("branchId") || undefined,
  });
  if (!parsed.success) redirect("/pin?error=invalid");

  const ip = (await headers()).get("x-forwarded-for") ?? "unknown";
  const rl = await rateLimit(`pin:${ip}:${parsed.data.profileId}`, 10, 60);
  if (!rl.allowed) redirect("/pin?error=rate-limited");

  const tenant = await getCurrentTenant();
  if (!tenant) redirect("/pin?error=unknown-tenant");

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, tenant_id, branch_id, role, pin_hash, is_active, failed_pin_attempts, locked_until")
    .eq("id", parsed.data.profileId)
    .eq("tenant_id", tenant.id)
    .maybeSingle();

  if (!profile || !profile.is_active || !profile.pin_hash) {
    redirect("/pin?error=invalid");
  }

  if (profile.locked_until && new Date(profile.locked_until) > new Date()) {
    redirect("/pin?error=locked");
  }

  const ok = await bcrypt.compare(parsed.data.pin, profile.pin_hash);
  if (!ok) {
    const attempts = (profile.failed_pin_attempts ?? 0) + 1;
    const locked =
      attempts >= DEFAULTS.pinLockoutAttempts
        ? new Date(Date.now() + DEFAULTS.pinLockoutMinutes * 60 * 1000).toISOString()
        : null;
    await admin
      .from("profiles")
      .update({ failed_pin_attempts: attempts, locked_until: locked })
      .eq("id", profile.id);
    redirect("/pin?error=invalid");
  }

  await admin
    .from("profiles")
    .update({ failed_pin_attempts: 0, locked_until: null, last_login_at: new Date().toISOString() })
    .eq("id", profile.id);

  // Phase 13: multi-branch staff apni shift ki branch chun sakta hai.
  // Owner tenant ki koi bhi active branch le sakta hai; baqi sirf assigned/home branch.
  let branchId = profile.branch_id as string | null;

  if (parsed.data.branchId) {
    const requested = parsed.data.branchId;
    const { data: branchRow } = await admin
      .from("branches")
      .select("id, is_active")
      .eq("id", requested)
      .eq("tenant_id", tenant.id)
      .maybeSingle();

    let allowed = false;
    if (branchRow && branchRow.is_active) {
      if (profile.role === "owner") {
        allowed = true;
      } else if (profile.branch_id === requested) {
        allowed = true;
      } else {
        const { data: membership } = await admin
          .from("branch_members")
          .select("branch_id")
          .eq("tenant_id", tenant.id)
          .eq("profile_id", profile.id)
          .eq("branch_id", requested)
          .maybeSingle();
        allowed = Boolean(membership);
      }
    }

    if (!allowed) redirect("/pin?error=invalid");
    branchId = requested;
  }

  const cookieStore = await cookies();
  const token = await signPinSession({
    profileId: profile.id,
    tenantId: profile.tenant_id ?? "",
    branchId,
    role: profile.role,
    deviceId: cookieStore.get("device_token")?.value ?? "unknown",
    lastActivity: Date.now(),
  });
  cookieStore.set(PIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });

  await writeAudit({
    tenantId: profile.tenant_id ?? "",
    actorId: profile.id,
    action: "staff.pin_login",
    entityType: "profile",
    entityId: profile.id,
    ip,
  });

  // Phase 18: waiter -> /pos, kitchen -> /kds, owner/manager -> /admin
  redirect(homeForRole(profile.role));
}

export async function logoutAction(): Promise<void> {
  const supabase = await createServerClient_();
  await supabase.auth.signOut();
  const cookieStore = await cookies();
  cookieStore.delete(PIN_SESSION_COOKIE);
  redirect("/login");
}

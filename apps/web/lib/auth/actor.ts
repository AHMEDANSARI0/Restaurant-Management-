import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient_ } from "@/lib/supabase/server";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { homeForRole } from "@/lib/auth/roles";

/**
 * Phase 18 — "is waqt kaun andar hai?"
 *
 * Do tarah ke log aate hain:
 *   1. Owner/manager — email + password (Supabase user) -> admin area.
 *   2. Waiter/kitchen/cashier — PIN (pos_session cookie) -> sirf POS/KDS.
 *
 * Admin ka layout isActor se pooch kar non-admin ko wapas POS par bhej deta hai,
 * taake waiter ghalti se bhi dashboard na dekh sake.
 */

export type Actor = {
  source: "user" | "pin";
  role: string;
  profileId: string | null;
  tenantId: string | null;
  branchId: string | null;
};

export async function getActor(): Promise<Actor | null> {
  // 1) Supabase user (owner/manager)
  try {
    const supabase = await createServerClient_();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const admin = createAdminClient();
      const { data: profile } = await admin
        .from("profiles")
        .select("id, role, tenant_id, branch_id")
        .eq("id", user.id)
        .maybeSingle();

      return {
        source: "user",
        // Profile na mile to bhi owner ko lockout na karein — email login ka matlab
        // hi ye hai ke ye admin-side ka banda hai.
        role: (profile?.role as string | undefined) ?? "owner",
        profileId: (profile?.id as string | undefined) ?? user.id,
        tenantId: (profile?.tenant_id as string | undefined) ?? null,
        branchId: (profile?.branch_id as string | undefined) ?? null,
      };
    }
  } catch {
    // env/DB issue — neeche PIN try karein
  }

  // 2) PIN session (staff)
  const token = (await cookies()).get(PIN_SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await verifyPinSession(token);
  if (!session) return null;

  return {
    source: "pin",
    role: session.role,
    profileId: session.profileId,
    tenantId: session.tenantId,
    branchId: session.branchId,
  };
}

/** Login ke baad kahan bhejein (role ke hisaab se). */
export function landingFor(actor: Actor | null): string {
  return homeForRole(actor?.role);
}

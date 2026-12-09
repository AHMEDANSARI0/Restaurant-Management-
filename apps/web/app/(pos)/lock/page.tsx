import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { LockScreen, type LockStaff } from "@/components/pos/lock-screen";

export const dynamic = "force-dynamic";

/**
 * Phase 57 — `/lock`.
 *
 * Auto-lock (idle) aur manual lock dono yahan aate hain. Screen ke liye sirf wo
 * staff dikhte hain jo is branch par kaam kar sakte hain aur jinka PIN set hai —
 * naam masked (maskName) taake shoulder-surfing se poora naam na khule.
 *
 * Bina session ke `/pin` par bhej dete hain (lock karne ke liye pehle andar hona
 * zaroori hai — warna ye screen "kaun sa staff hai" bata deti).
 */
export default async function LockPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId || !session.branchId) {
    redirect("/pin?error=session-required");
  }

  const admin = createAdminClient();
  const settings = await loadSecuritySettings(session.tenantId);

  const { data: profiles } = await admin
    .from("profiles")
    .select("id, full_name, role, pin_hash, branch_id, is_active")
    .eq("tenant_id", session.tenantId)
    .eq("is_active", true)
    .not("pin_hash", "is", null)
    .order("full_name");

  const staff: LockStaff[] = (profiles ?? [])
    // Owner kisi bhi branch se switch kar sakta hai; baqi apni branch par.
    .filter((row) => {
      if (row.id === session.profileId) return true;
      if (row.role === "owner") return true;
      return (row.branch_id as string | null) === session.branchId;
    })
    .map((row) => ({
      id: row.id as string,
      name: (row.full_name as string) ?? "",
      role: row.role as string,
      current: row.id === session.profileId,
    }));

  const next = typeof params.next === "string" && params.next.startsWith("/") ? params.next : "/pos";

  return (
    <main className="surface-pos flex min-h-dvh flex-col">
      <LockScreen
        staff={staff}
        currentProfileId={session.profileId}
        next={next}
        reason={params.reason ?? null}
        idleMinutes={settings.idleMinutes}
      />
    </main>
  );
}

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { OfflineCentre } from "./offline-centre";

export const dynamic = "force-dynamic";

/**
 * Phase 56 — offline centre (POS).
 *
 * Offline din ke baad cashier/manager yahan aata hai: kya bhejna baqi hai,
 * kya conflict hai, kaun sa print ruka hai. Sab kuch device par (IndexedDB),
 * is liye ye screen offline bhi khulti hai.
 */
export default async function PosOfflinePage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) redirect("/pin?error=session-required");

  const tr = await getTr();

  return (
    <main className="surface-pos flex min-h-screen flex-col gap-4 p-4">
      <PageIntro
        icon="database"
        title={tr("Offline centre")}
        hint={tr("Bhejne baqi kaam, conflict aur print queue")}
      />
      <OfflineCentre tenantId={session.tenantId} draftId={null} />
    </main>
  );
}

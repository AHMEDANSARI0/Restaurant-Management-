import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosSettings } from "@/lib/pos/settings";
import { loadShiftSummary } from "@/lib/payments/shift";
import { ShiftPanel } from "@/components/pos/shift-panel";

export const dynamic = "force-dynamic";

export default async function ShiftPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    redirect("/pin?error=session-required");
  }

  const [settings, summary] = await Promise.all([
    loadPosSettings(session.tenantId, session.branchId),
    loadShiftSummary(session.tenantId, session.branchId),
  ]);

  const openShift = summary && summary.status === "open" ? summary : null;
  const lastClosed = summary && summary.status !== "open" ? summary : null;

  return (
    <main className="surface-pos mx-auto flex min-h-screen max-w-md flex-col gap-4 p-4">
      <header className="flex items-center justify-between">
        <h1 className="font-heading text-lg font-semibold">Cash shift</h1>
        <a href="/pos" className="min-h-[44px] px-3 text-sm underline">
          Back to POS
        </a>
      </header>
      <ShiftPanel
        initialShift={openShift ?? lastClosed}
        currencyCode={settings.currency.code}
        currencySymbol={settings.currency.symbol}
        currencyExponent={settings.currency.exponent}
        displayDecimals={settings.displayDecimals}
      />
    </main>
  );
}

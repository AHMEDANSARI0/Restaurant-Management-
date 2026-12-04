import { notFound } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { loadRunByToken } from "@/lib/delivery/data";
import { formatMoney } from "@/lib/inventory/format";
import { RiderCard } from "@/components/delivery/rider-card";

export const dynamic = "force-dynamic";

/**
 * Phase 37 — rider ka link (`/rider/<token>`).
 *
 * Login nahi: token hi chabi hai. Is liye page par sirf woh baat hai jo rider ko
 * chahiye — pata, customer, paisa, aur aik bara button.
 */
export default async function RiderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const run = await loadRunByToken(token);
  if (!run) notFound();

  const tr = await getTr();

  return (
    <RiderCard
      token={token}
      tr={tr}
      run={{
        orderNumber: run.orderNumber,
        status: run.status,
        customerName: run.customerName,
        customerPhone: run.customerPhone,
        address: run.address,
        landmark: run.landmark,
        etaMinutes: run.etaMinutes,
        restaurantName: run.restaurantName,
        totalText: formatMoney(run.totalMinor, 2),
      }}
    />
  );
}

import { notFound } from "next/navigation";
import { loadPublicOrderStatus } from "@/lib/public/menu";
import { loadPublicBill } from "@/lib/claims/data";
import { OrderTracker } from "@/components/public/order-tracker";
import { BillClaim } from "@/components/public/bill-claim";
import { GuestDataPanel } from "@/components/public/guest-data";
import { exportGuestDataAction, anonymizeGuestDataAction } from "@/lib/website/guest-actions";

export const dynamic = "force-dynamic";

export default async function PublicOrderPage({
  params,
}: {
  params: Promise<{ token: string; orderToken: string }>;
}) {
  const { orderToken } = await params;
  const [status, bill] = await Promise.all([
    loadPublicOrderStatus(orderToken),
    loadPublicBill(orderToken),
  ]);

  if (!status) notFound();

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-4 p-4">
      <header className="border-b pb-3">
        <h1 className="font-heading text-xl font-semibold">Order #{status.orderNumber}</h1>
        <p className="text-sm text-muted-foreground">
          {status.branchName}
          {status.tableLabel ? ` · Table ${status.tableLabel}` : ""}
        </p>
      </header>

      <OrderTracker initial={status} orderToken={orderToken} />

      <BillClaim orderToken={orderToken} initial={bill} />

      <GuestDataPanel
        orderToken={orderToken}
        exportData={exportGuestDataAction}
        anonymize={anonymizeGuestDataAction}
      />
    </main>
  );
}

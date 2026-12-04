import Link from "next/link";
import { notFound } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { loadPublicOrderStatus } from "@/lib/public/menu";
import { loadPublicBill } from "@/lib/claims/data";
import { loadTableContext } from "@/lib/qr/data";
import { OrderTracker } from "@/components/public/order-tracker";
import { BillClaim } from "@/components/public/bill-claim";
import { GuestDataPanel } from "@/components/public/guest-data";
import { exportGuestDataAction, anonymizeGuestDataAction } from "@/lib/website/guest-actions";

export const dynamic = "force-dynamic";

/** Phase 46.5 — table se order ki live halat + bill + pay-at-table. */
export default async function TableOrderPage({
  params,
}: {
  params: Promise<{ token: string; orderToken: string }>;
}) {
  const { token, orderToken } = await params;
  const tr = await getTr();

  const [context, status, bill] = await Promise.all([
    loadTableContext(token),
    loadPublicOrderStatus(orderToken),
    loadPublicBill(orderToken),
  ]);

  if (!context || !status) notFound();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-4 p-4">
      <header className="border-b pb-3">
        <p className="text-xs text-muted-foreground">
          {context.tenantName} · {context.branchName}
        </p>
        <h1 className="font-heading text-xl font-semibold">
          {tr("Order #{number}", { number: String(status.orderNumber) })}
        </h1>
        <p className="text-sm text-muted-foreground">
          {tr("Table {table}", { table: context.tableCode })}
        </p>
      </header>

      <OrderTracker initial={status} orderToken={orderToken} />

      <BillClaim orderToken={orderToken} initial={bill} />

      <Link
        href={`/t/${token}`}
        className="inline-flex min-h-[44px] items-center justify-center rounded-md border px-4 text-sm"
      >
        {tr("Back to the table menu")}
      </Link>

      <GuestDataPanel
        orderToken={orderToken}
        exportData={exportGuestDataAction}
        anonymize={anonymizeGuestDataAction}
      />
    </main>
  );
}

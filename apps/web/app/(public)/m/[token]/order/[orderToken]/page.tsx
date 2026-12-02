import { notFound } from "next/navigation";
import { loadPublicOrderStatus } from "@/lib/public/menu";
import { OrderTracker } from "@/components/public/order-tracker";

export const dynamic = "force-dynamic";

export default async function PublicOrderPage({
  params,
}: {
  params: Promise<{ token: string; orderToken: string }>;
}) {
  const { orderToken } = await params;
  const status = await loadPublicOrderStatus(orderToken);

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
    </main>
  );
}

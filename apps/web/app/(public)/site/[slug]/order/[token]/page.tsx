import type { Metadata } from "next";
import Link from "next/link";
import { getTr } from "@/lib/i18n/server";
import { loadPlacedOrder } from "@/lib/website/cart-server";
import { formatMoney } from "@/lib/inventory/format";
import { BillClaim } from "@/components/public/bill-claim";
import { loadSitePayment } from "@/lib/website/payment";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Order confirmed",
  robots: { index: false, follow: false },
};

const STATUS: Record<string, string> = {
  sent_to_kitchen: "Kitchen ko chala gaya",
  in_kitchen: "Ban raha hai",
  ready: "Tayyar hai",
  out_for_delivery: "Rider ke paas",
  served: "De diya gaya",
  completed: "Mukammal",
  cancelled: "Cancel ho gaya",
};

/** 48.3 — order lagne ke baad ki tasdeeq (token se, koi login nahi). */
export default async function SiteOrderDonePage({
  params,
}: {
  params: Promise<{ slug: string; token: string }>;
}) {
  const { slug, token } = await params;
  const tr = await getTr();
  const [order, payment] = await Promise.all([loadPlacedOrder(token), loadSitePayment(slug, token)]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col gap-4 px-4 py-6">
      <h1 className="font-heading text-lg font-semibold">{tr("Order mil gaya")}</h1>

      {order === null ? (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Ye order nahi mila — link ghalat ho sakta hai.")}
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="rounded-md bg-emerald-500/10 p-3 text-emerald-700">
            {tr("Order number")}: <strong>#{order.orderNumber}</strong> · {tr(STATUS[order.status] ?? order.status)}
          </p>

          <ul className="space-y-1">
            {order.items.map((item) => (
              <li key={item.name} className="flex justify-between">
                <span>
                  {item.name} × {item.quantityMilli / 1000}
                </span>
                <span className="tabular-nums">{formatMoney(item.totalMinor, 0)}</span>
              </li>
            ))}
          </ul>

          {order.requestedFor ? (
            <p className="text-xs text-muted-foreground">
              {tr("Aap ne ye waqt chuna tha")}:{" "}
              {new Date(order.requestedFor).toLocaleString("en-PK", {
                weekday: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          ) : null}

          <p className="flex justify-between border-t pt-2 font-semibold">
            <span>{tr("Total")}</span>
            <span className="tabular-nums">{formatMoney(order.totalMinor, 0)}</span>
          </p>

          <p className="text-xs text-muted-foreground">
            {tr("Payment rider/counter par hogi — online paisa nahi liya jata.")}
          </p>
        </div>
      )}

      {order && payment.onlineMethods.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-heading text-base font-semibold">{tr("Online payment")}</h2>
          <p className="text-xs text-muted-foreground">
            {tr(
              "Agar aap ne JazzCash / bank se paisa bhej diya hai to reference likh dein. Paisa tabhi maana jayega jab restaurant apne account mein dekh kar confirm karega — jhoot bolne se bill kam nahi hota.",
            )}
          </p>
          <BillClaim orderToken={token} initial={payment.bill} audience="online" />
        </section>
      ) : order ? (
        <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
          {tr("Is restaurant ne online payment ke tareeqe chalu nahi kiye — paisa rider/counter par dein.")}
        </p>
      ) : null}

      <Link href={`/site/${slug}`} className="text-sm underline">
        {tr("Wapas website")}
      </Link>
    </main>
  );
}

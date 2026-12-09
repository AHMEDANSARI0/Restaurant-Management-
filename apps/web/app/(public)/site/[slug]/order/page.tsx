import type { Metadata } from "next";
import Link from "next/link";
import { getTr } from "@/lib/i18n/server";
import { loadAreaQuotes, loadOtpThreshold, loadSiteOrderContext, loadSiteSlots } from "@/lib/website/cart-server";
import { SiteCheckout } from "@/components/public/website/site-checkout";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  empty: "Cart khali hai — pehle dish chunein.",
  name: "Naam likhein (2 harf se zyada).",
  phone: "Phone number sahi likhein.",
  address: "Delivery address likhein.",
  area: "Is area mein delivery nahi hoti — dusra area chunein.",
  minimum: "Order minimum se kam hai — thora aur add karein.",
  sold_out: "Koi dish abhi khatam ho gayi — cart se hata kar dobara koshish karein.",
  variant: "Variant purana ho gaya — dish dobara add karein.",
  paused: "Kitchen ne abhi naya order lena band kiya hua hai.",
  closed: "Is waqt online order band hai.",
  rate: "Isi number se thori der mein kai order aa gaye — 10 minute baad koshish karein.",
  quantity: "Quantity 1 se 99 ke darmiyan rakhein.",
  type: "Order ka qism sahi nahi.",
  otp: "Is raqam par code lazmi hai — code bhej kar likhein.",
  otp_wrong: "Code ghalat hai — dobara dekhein.",
  otp_expired: "Code ki muddat khatam — naya code bhejein.",
  otp_used: "Ye code pehle istemaal ho chuka hai — naya bhejein.",
  otp_phone: "Code kisi aur number par gaya tha — wohi number likhein.",
  otp_attempts: "Bohat dafa ghalat code — thori dair baad koshish karein.",
  slot_past: "Jo waqt chuna tha woh guzar gaya — naya waqt chunein.",
  slot_far: "Itna aage order nahi le sakte — qareeb ka waqt chunein.",
  not_found: "Ye restaurant ab available nahi.",
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: `Order · ${slug}`,
    robots: { index: false, follow: false },
  };
}

/** 48.3 — website cart ka checkout (paisa yahan nahi liya jata; cash on delivery/pickup). */
export default async function SiteCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const tr = await getTr();
  const context = await loadSiteOrderContext(slug);
  const [quotes, slotData, otpThresholdMinor] = await Promise.all([
    context.delivers ? loadAreaQuotes(slug, context.areas) : Promise.resolve([]),
    context.canOrder ? loadSiteSlots(slug, 1) : Promise.resolve({ slots: [], busy: false }),
    loadOtpThreshold(slug),
  ]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between gap-3 border-b pb-3">
        <h1 className="font-heading text-lg font-semibold">{tr("Checkout")}</h1>
        <Link href={`/site/${slug}`} className="text-sm underline">
          {tr("Wapas website")}
        </Link>
      </header>

      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[error] ?? "Order nahi hua — dobara koshish karein.")}
        </p>
      ) : null}

      <SiteCheckout
        slug={slug}
        currency={context.currency}
        quotes={quotes}
        slots={slotData.slots}
        otpThresholdMinor={otpThresholdMinor}
        canOrder={context.canOrder}
        busy={context.busy}
        busyNote={context.busyNote}
        labels={{
          cart: tr("Cart"),
          empty: tr("Cart khali hai."),
          back: tr("Wapas menu"),
          name: tr("Naam"),
          phone: tr("Phone"),
          orderType: tr("Order ka qism"),
          delivery: tr("Delivery"),
          takeaway: tr("Takeaway"),
          pickup: tr("Khud aa kar lein"),
          area: tr("Area"),
          chooseArea: tr("Area chunein"),
          address: tr("Poora pata"),
          notes: tr("Koi khaas baat (optional)"),
          subtotal: tr("Samaan"),
          deliveryFee: tr("Delivery charge"),
          total: tr("Total"),
          place: tr("Order karein"),
          minimum: tr("Minimum order"),
          notDelivering: tr("Is waqt online order band hai — phone karein."),
          cashNotice: tr("Payment rider/counter par hogi — online paisa nahi liya jata."),
          remove: tr("Kam karein"),
          plus: tr("Zyada karein"),
          when: tr("Kab chahiye"),
          asap: tr("Jitni jaldi ho jaye"),
          otpTitle: tr("Is raqam par code lazmi hai"),
          otpWhy: tr("Barhi raqam par hum code bhejte hain — ghalat number se order na ho."),
          otpSend: tr("Code bhejein"),
          otpSending: tr("Bhej rahe hain…"),
          otpSent: tr("Code bhej diya — phone dekhein."),
          otpCode: tr("Code"),
          otpDegraded: tr("Code ka raasta abhi kaam nahi kar raha — order restaurant ki manzoori par jayega, code ke baghair."),
          otpNeeded: tr("Is raqam par code ki zaroorat nahi — seedha order karein."),
          otpFailed: tr("Code nahi gaya — phone number check karein."),
          phoneFirst: tr("Pehle phone number likhein."),
        }}
      />
    </main>
  );
}

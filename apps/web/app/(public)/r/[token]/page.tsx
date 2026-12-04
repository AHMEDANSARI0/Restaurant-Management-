import { notFound } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { loadReservationByToken } from "@/lib/tables/reservations-data";
import { partyText, reservationLabelKey, timeText } from "@/lib/tables/reservations";
import { CancelReservation } from "@/components/public/cancel-reservation";

export const dynamic = "force-dynamic";

export default async function ReservationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const reservation = await loadReservationByToken(token);
  if (!reservation) notFound();

  const tr = await getTr();
  const date = new Date(reservation.reservedFor);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-5">
      <header>
        <p className="text-xs text-muted-foreground">{reservation.restaurant}</p>
        <h1 className="font-heading text-xl font-semibold">{tr("Your reservation")}</h1>
      </header>

      <section className="rounded-lg border p-4 text-sm">
        <p className="font-medium">{reservation.customerName}</p>
        <p className="text-muted-foreground">{partyText(reservation.partySize)}</p>
        <p className="mt-2 tabular-nums text-base">
          {Number.isNaN(date.getTime())
            ? "—"
            : new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Karachi",
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              }).format(date)}{" "}
          · {timeText(reservation.reservedFor)}
        </p>
        {reservation.tableCode ? (
          <p className="text-muted-foreground">{tr("Table")}: {reservation.tableCode}</p>
        ) : null}
        <p className="mt-2">
          {tr("Status")}: <strong>{tr(reservationLabelKey(reservation.status))}</strong>
        </p>
      </section>

      {reservation.status === "booked" ? <CancelReservation token={token} /> : null}

      <p className="mt-auto text-center text-xs text-muted-foreground">
        {tr("Please arrive on time — the table is held for 15 minutes.")}
      </p>
    </main>
  );
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleAlert, Smartphone } from "lucide-react";
import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { FlowHeader } from "@/components/passenger/shell";
import { ButtonLink } from "@/components/ui/button";
import { Badge, EmptyState, PageLoader, Spinner } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { bookingPath } from "@/lib/guest-bookings";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import { formatClock } from "@/shared/time";
import type { BookingDTO, PublicConfigDTO, TicketDTO } from "@/shared/types";

function Countdown({ until }: { until: string }) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000));
  return (
    <p className="text-sm font-medium text-warning-ink tabular">
      {t("payment.secondsLeft", { count: seconds })}
    </p>
  );
}

/** While the passenger approves the Mobile Money request on their phone (SRS 7.1). */
function Waiting({ booking }: { booking: BookingDTO }) {
  const { t } = useI18n();
  const config = useQuery({ queryKey: ["config"], queryFn: () => apiFetch<PublicConfigDTO>("/config") });
  const mock =
    booking.payment &&
    booking.payment.method !== "cash" &&
    config.data?.payments[booking.payment.method] === "mock";
  return (
    <section className="rounded-2xl bg-canvas p-6 text-center">
      <Smartphone className="mx-auto size-10" aria-hidden />
      <h2 className="mt-3 text-xl font-semibold">{t("payment.waitingTitle")}</h2>
      <p className="mt-1 text-[15px] text-muted">
        {t("payment.approveOnPhone", { amount: formatRwf(booking.totalRwf) })}
      </p>
      <div className="mt-4 flex flex-col items-center gap-2">
        <Spinner />
        {booking.holdExpiresAt ? <Countdown until={booking.holdExpiresAt} /> : null}
      </div>
      {mock ? <p className="mt-4 text-sm text-muted">{t("payment.waitingMock")}</p> : null}
    </section>
  );
}

/** A ticket with the fields of the agency's paper ticket (SRS 4.4). */
function TicketCard({ booking, ticket }: { booking: BookingDTO; ticket: TicketDTO }) {
  const { t, locale } = useI18n();
  const row = (label: string, value: string) => (
    <div>
      <dt className="text-sm text-faint">{label}</dt>
      <dd className="text-[17px] font-medium">{value}</dd>
    </div>
  );
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-paper">
      <div className="flex items-center justify-between gap-3 bg-ink px-5 py-4 text-white">
        <div>
          <p className="text-sm text-neutral-300">{t("ticket.ticketId")}</p>
          <p className="font-mono text-2xl font-bold tracking-wider">{ticket.ticketCode}</p>
        </div>
        {ticket.redeemedAt ? (
          <Badge tone="neutral">
            {t("ticket.usedOn", { time: formatDateTime(ticket.redeemedAt, locale) })}
          </Badge>
        ) : null}
      </div>
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <CompanyLogo name={booking.trip.company.name} url={booking.trip.company.logoUrl} size={40} />
        <p className="font-semibold">{booking.trip.company.name}</p>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-[1fr_auto]">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          {row(t("ticket.operator"), booking.trip.company.name)}
          {row(t("ticket.route"), `${booking.trip.origin.name} → ${booking.trip.destination.name}`)}
          {row(
            t("ticket.departure"),
            `${formatDate(booking.trip.departureAt, locale)} · ${formatClock(booking.trip.departureAt)}`,
          )}
          {row(t("ticket.plate"), booking.trip.plateNumber)}
          {row(t("ticket.seat"), ticket.seatNumber)}
          {row(t("ticket.fare"), formatRwf(booking.priceRwf))}
          {row(t("ticket.traveler"), ticket.passengerName ?? booking.passengerName ?? "—")}
          {row(t("booking.phone"), booking.passengerPhone || "—")}
        </dl>
        <div className="flex flex-col items-center gap-2">
          <QRCodeSVG value={ticket.qrToken} size={132} level="M" />
          <p className="text-sm text-faint">{t("ticket.validationCode")}</p>
          <p className="font-mono text-xl font-bold tracking-widest">{ticket.validationCode}</p>
        </div>
      </div>
    </article>
  );
}

export default function TicketPage() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>() ?? { id: "" };
  const { data: booking, isLoading } = useQuery({
    queryKey: ["booking", id],
    queryFn: () => apiFetch<BookingDTO>(bookingPath(id)),
    // Follows the payment until it is settled.
    refetchInterval: (query) => (query.state.data?.status === "pending_payment" ? 2000 : false),
  });

  if (isLoading) return <PageLoader />;
  if (!booking) {
    return (
      <>
        <FlowHeader title={t("ticket.title")} backHref="/bookings" />
        <EmptyState title={t("errors.NOT_FOUND")} />
      </>
    );
  }

  return (
    <div className="min-h-dvh pb-16">
      <FlowHeader
        title={t("ticket.title")}
        subtitle={`${t("ticket.reference")} ${booking.reference}`}
        backHref="/bookings"
      />
      <main className="space-y-5 px-6 py-6">
        {booking.status === "pending_payment" ? <Waiting booking={booking} /> : null}

        {booking.status === "confirmed" ? (
          <>
            <p className="text-[15px] text-muted">{t("ticket.collectHint")}</p>
            {booking.tickets.map((ticket) => (
              <TicketCard key={ticket.id} booking={booking} ticket={ticket} />
            ))}
          </>
        ) : null}

        {booking.status === "expired" || booking.status === "cancelled" ? (
          <section className="rounded-2xl border border-line p-6 text-center">
            <CircleAlert className="mx-auto size-10 text-error-ink" aria-hidden />
            <h2 className="mt-3 text-xl font-semibold">{t("ticket.notPaidTitle")}</h2>
            <p className="mt-1 text-[15px] text-muted">
              {booking.payment?.status === "refund_due" ? t("ticket.refundDue") : t("ticket.notPaidBody")}
            </p>
            <ButtonLink href="/" className="mt-5">
              {t("booking.bookAnother")}
            </ButtonLink>
          </section>
        ) : null}
      </main>
    </div>
  );
}

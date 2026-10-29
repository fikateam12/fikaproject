"use client";

import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef } from "react";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatPhone, formatRwf } from "@/shared/money";
import { formatClock } from "@/shared/time";
import type { BookingDTO, TicketCheckDTO } from "@/shared/types";

// Paper tickets printed at the station desk (SRS 2.1), with the agency fields of SRS 4.4, and the
// provisional receipt of a cash sale made offline (SRS 3.5).

export interface PrintableTicket {
  companyName: string;
  companyLogoUrl: string | null;
  origin: string;
  destination: string;
  departureAt: string;
  plateNumber: string;
  seatNumber: string;
  fareRwf: number;
  passengerName: string | null;
  passengerPhone: string | null;
  ticketCode: string;
  validationCode: string;
  qrToken: string;
}

export interface ProvisionalReceipt {
  label: string;
  seats: number;
  passengerName: string | null;
  passengerPhone: string;
  amountRwf: number;
  clientId: string;
  hash: string;
  recordedAt: string;
}

/** A parcel receipt (SRS 6.2.1 stage 4), also as a [DUPLICATE REPRINT] (6.2.2 A). */
export interface PrintableParcel {
  code: string;
  pickupCode: string;
  companyName: string;
  companyLogoUrl: string | null;
  origin: string;
  destination: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
  loggedAt: string;
  agentName: string | null;
  duplicate: boolean;
  offline: boolean;
  receiptUrl: string | null;
}

export type PrintContent =
  | { kind: "tickets"; tickets: PrintableTicket[] }
  | { kind: "provisional"; receipt: ProvisionalReceipt }
  | { kind: "parcel"; parcel: PrintableParcel };

/** A new id prints again, even the same content. */
export type PrintJob = PrintContent & { id: number };

export function ticketsOfBooking(booking: BookingDTO): PrintableTicket[] {
  return booking.tickets.map((ticket) => ({
    companyName: booking.trip.company.name,
    companyLogoUrl: booking.trip.company.logoUrl,
    origin: booking.trip.origin.name,
    destination: booking.trip.destination.name,
    departureAt: booking.trip.departureAt,
    plateNumber: booking.trip.plateNumber,
    seatNumber: ticket.seatNumber,
    fareRwf: booking.priceRwf,
    passengerName: ticket.passengerName ?? booking.passengerName,
    passengerPhone: booking.passengerPhone,
    ticketCode: ticket.ticketCode,
    validationCode: ticket.validationCode,
    qrToken: ticket.qrToken,
  }));
}

export function ticketOfCheck(ticket: NonNullable<TicketCheckDTO["ticket"]>): PrintableTicket {
  return {
    companyName: ticket.companyName,
    companyLogoUrl: ticket.companyLogoUrl,
    origin: ticket.origin,
    destination: ticket.destination,
    departureAt: ticket.departureAt,
    plateNumber: ticket.plateNumber,
    seatNumber: ticket.seatNumber,
    fareRwf: ticket.fareRwf,
    passengerName: ticket.passengerName,
    passengerPhone: ticket.passengerPhone,
    ticketCode: ticket.ticketCode,
    validationCode: ticket.validationCode,
    qrToken: ticket.qrToken,
  };
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 text-[11pt] leading-snug">
      <span>{label}</span>
      <strong className="text-right">{value}</strong>
    </div>
  );
}

function TicketPaper({ ticket }: { ticket: PrintableTicket }) {
  const { t, locale } = useI18n();
  return (
    <div className="print-ticket space-y-1 pb-4 font-mono">
      {ticket.companyLogoUrl ? (
        // biome-ignore lint/performance/noImgElement: printed through the browser, straight from the API
        <img src={ticket.companyLogoUrl} alt="" className="mx-auto h-14 w-auto object-contain grayscale" />
      ) : null}
      <p className="text-center text-[14pt] font-bold">{ticket.companyName}</p>
      <p className="flex items-center justify-center gap-1.5 text-[10pt]">
        {/* biome-ignore lint/performance/noImgElement: printed receipt, a static SVG */}
        <img src="/icons/light-logo.svg" alt="" className="h-[4mm] w-auto" />
        FIKA
      </p>
      <hr className="my-1 border-black" />
      <Line label={t("ticket.route")} value={`${ticket.origin} → ${ticket.destination}`} />
      <Line label={t("common.date")} value={formatDate(ticket.departureAt, locale)} />
      <Line label={t("common.time")} value={formatClock(ticket.departureAt)} />
      <Line label={t("ticket.seat")} value={ticket.seatNumber} />
      <Line label={t("ticket.plate")} value={ticket.plateNumber} />
      <Line label={t("ticket.fare")} value={formatRwf(ticket.fareRwf)} />
      <Line label={t("ticket.traveler")} value={ticket.passengerName ?? "—"} />
      <Line label={t("booking.phone")} value={formatPhone(ticket.passengerPhone) || "—"} />
      <hr className="my-1 border-black" />
      <Line label={t("ticket.ticketId")} value={ticket.ticketCode} />
      <Line label={t("ticket.validationCode")} value={ticket.validationCode} />
      <div className="flex justify-center pt-2">
        <QRCodeSVG value={ticket.qrToken} size={120} level="M" />
      </div>
    </div>
  );
}

function ProvisionalPaper({ receipt }: { receipt: ProvisionalReceipt }) {
  const { t, locale } = useI18n();
  return (
    <div className="print-ticket space-y-1 pb-4 font-mono">
      <p className="text-center text-[13pt] font-bold">{t("desk.print.provisional")}</p>
      <p className="text-center text-[10pt]">{t("desk.print.provisionalBody")}</p>
      <hr className="my-1 border-black" />
      <Line label={t("ticket.route")} value={receipt.label} />
      <Line label={t("booking.places")} value={String(receipt.seats)} />
      <Line label={t("ticket.fare")} value={formatRwf(receipt.amountRwf)} />
      <Line label={t("ticket.traveler")} value={receipt.passengerName ?? "—"} />
      <Line label={t("booking.phone")} value={formatPhone(receipt.passengerPhone)} />
      <Line
        label={t("common.date")}
        value={`${formatDate(receipt.recordedAt, locale)} ${formatClock(receipt.recordedAt)}`}
      />
      <hr className="my-1 border-black" />
      <p className="break-all text-[8pt]">{receipt.clientId}</p>
      <p className="break-all text-[8pt]">SHA-256 {receipt.hash}</p>
    </div>
  );
}

function ParcelPaper({ parcel }: { parcel: PrintableParcel }) {
  const { t, locale } = useI18n();
  return (
    <div className="print-ticket space-y-1 pb-4 font-mono">
      {parcel.duplicate ? (
        <p className="text-center text-[12pt] font-bold">{t("parcels.print.duplicate")}</p>
      ) : null}
      {parcel.companyLogoUrl ? (
        // biome-ignore lint/performance/noImgElement: printed through the browser, straight from the API
        <img src={parcel.companyLogoUrl} alt="" className="mx-auto h-14 w-auto object-contain grayscale" />
      ) : null}
      <p className="text-center text-[14pt] font-bold">{parcel.companyName}</p>
      <p className="flex items-center justify-center gap-1.5 text-[10pt]">
        {/* biome-ignore lint/performance/noImgElement: printed receipt, a static SVG */}
        <img src="/icons/light-logo.svg" alt="" className="h-[4mm] w-auto" />
        FIKA · {t("parcels.print.title")}
      </p>
      {parcel.offline ? <p className="text-center text-[9pt]">{t("parcels.print.offline")}</p> : null}
      <hr className="my-1 border-black" />
      <Line label={t("parcels.print.parcelId")} value={parcel.code} />
      <Line label={t("ticket.route")} value={`${parcel.origin} → ${parcel.destination}`} />
      <Line
        label={t("parcels.print.loggedAt")}
        value={`${formatDate(parcel.loggedAt, locale)} ${formatClock(parcel.loggedAt)}`}
      />
      <Line label={t("parcels.print.sender")} value={parcel.senderName} />
      <Line label={t("common.phone")} value={formatPhone(parcel.senderPhone)} />
      <Line label={t("parcels.print.receiver")} value={parcel.receiverName} />
      <Line label={t("common.phone")} value={formatPhone(parcel.receiverPhone)} />
      <Line label={t("parcels.print.contents")} value={parcel.description} />
      <Line label={t("parcels.print.fee")} value={formatRwf(parcel.feeRwf)} />
      <Line label={t("parcels.print.paid")} value={t(`parcels.payment.${parcel.paymentMethod}`)} />
      {parcel.agentName ? <Line label={t("parcels.print.agent")} value={parcel.agentName} /> : null}
      <hr className="my-1 border-black" />
      {/* The agent circles this box in red before handing the receipt over (6.2.1 stage 4). */}
      <p className="text-center text-[10pt] font-bold">{t("parcels.print.pickupCode")}</p>
      <p className="mx-auto w-fit border-[3px] border-black px-4 py-1 text-center text-[26pt] font-bold tracking-[0.2em]">
        {parcel.pickupCode}
      </p>
      <p className="text-center text-[9pt]">{t("parcels.print.keep", { station: parcel.destination })}</p>
      {parcel.receiptUrl ? (
        <div className="flex justify-center pt-2">
          <QRCodeSVG value={parcel.receiptUrl} size={110} level="M" />
        </div>
      ) : null}
    </div>
  );
}

/** Renders the job off screen and opens the print dialog each time a new job comes. */
export function PrintArea({ job }: { job: PrintJob | null }) {
  const area = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: print once per job id
  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    // Wait for the company logo (at most 2 seconds; a ticket without it beats no ticket).
    const images = [...(area.current?.querySelectorAll("img") ?? [])].filter((img) => !img.complete);
    const loaded = Promise.all(
      images.map((img) => new Promise((resolve) => img.addEventListener("load", resolve, { once: true }))),
    );
    const ready = Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 2000))]);
    const timer = setTimeout(() => {
      void ready.then(() => {
        if (!cancelled) window.print();
      });
    }, 50);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job?.id]);
  if (!job) return null;
  return (
    <div ref={area} className="print-only" aria-hidden>
      {job.kind === "tickets" ? (
        job.tickets.map((ticket) => <TicketPaper key={ticket.ticketCode} ticket={ticket} />)
      ) : job.kind === "parcel" ? (
        <ParcelPaper parcel={job.parcel} />
      ) : (
        <ProvisionalPaper receipt={job.receipt} />
      )}
    </div>
  );
}

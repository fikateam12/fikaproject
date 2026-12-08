"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDownUp, BusFront, CheckCircle2, XCircle } from "lucide-react";
import { useId, useState } from "react";
import { isJourney, LocationPicker, useConnections } from "@/components/location-picker";
import { TripCard } from "@/components/passenger/trip";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, Skeleton, Spinner } from "@/components/ui/feedback";
import { Input, Label, PhoneInput, Stepper } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDayLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn, randomKey } from "@/lib/utils";
import { MAX_PLACES_PER_BOOKING } from "@/shared/constants";
import { formatRwf, networkOf, normalizeRwPhone } from "@/shared/money";
import { addDays, formatClock, kigaliDate } from "@/shared/time";
import type { BookingDTO, LocationLite, TripDTO } from "@/shared/types";

// Assisted booking (SRS 2.1, 2.2 "Book Ticket — Assisted"): the agent finds the bus with the
// passenger, enters their number, and the passenger approves the Mobile Money payment on their own
// phone. The booking carries the agent's id; the passenger gets the ticket by SMS.

function PlaceButton({
  label,
  place,
  onClick,
}: {
  label: string;
  place: LocationLite | null;
  onClick: () => void;
}) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onClick} className="w-full px-5 py-3.5 text-left">
      <span className="block text-sm text-faint">{label}</span>
      <span className={cn("block text-[17px]", place ? "text-ink" : "text-faint")}>
        {place?.name ?? t("agentPortal.book.choose")}
      </span>
    </button>
  );
}

function BookingResult({ id, onDone }: { id: string; onDone: () => void }) {
  const { t } = useI18n();
  const booking = useQuery({
    queryKey: ["agent", "booking", id],
    queryFn: () => apiFetch<BookingDTO>(`/bookings/${id}`),
    refetchInterval: (query) => (query.state.data?.status === "pending_payment" ? 2000 : false),
  });
  const status = booking.data?.status;
  if (!booking.data || status === "pending_payment") {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <Spinner />
        <p className="text-lg font-medium">{t("agentPortal.book.waiting")}</p>
      </div>
    );
  }
  const ok = status === "confirmed";
  return (
    <div className="space-y-5 py-8">
      <div className="flex flex-col items-center gap-3 text-center">
        {ok ? (
          <CheckCircle2 className="size-14 text-success-ink" aria-hidden />
        ) : (
          <XCircle className="size-14 text-error-ink" aria-hidden />
        )}
        <p className="text-xl font-semibold">
          {ok ? t("agentPortal.book.confirmed") : t("agentPortal.book.failed")}
        </p>
        <p className="font-mono text-muted">{booking.data.reference}</p>
      </div>
      {ok ? (
        <ul className="divide-y divide-line rounded-2xl bg-canvas">
          {booking.data.tickets.map((ticket) => (
            <li key={ticket.id} className="flex items-center justify-between px-5 py-3">
              <span>
                {t("ticket.seat")} <strong className="tabular">{ticket.seatNumber}</strong>
              </span>
              <span className="font-mono text-sm">{ticket.ticketCode}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <Button size="xl" block onClick={onDone}>
        {t("agentPortal.book.another")}
      </Button>
    </div>
  );
}

export default function AgentBookPage() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const phoneId = useId();
  const nameId = useId();
  const payerId = useId();
  const [from, setFrom] = useState<LocationLite | null>(null);
  const [to, setTo] = useState<LocationLite | null>(null);
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const reach = useConnections();
  const [date, setDate] = useState(today);
  const [trip, setTrip] = useState<TripDTO | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [payer, setPayer] = useState("");
  const [seats, setSeats] = useState(1);
  // The names of travellers 2, 3, …: each ticket carries its own traveller's name.
  const [others, setOthers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [bookingId, setBookingId] = useState<string | null>(null);
  // One key per attempt, so a retried request can't charge twice (SRS 3.3).
  const [idempotencyKey, setIdempotencyKey] = useState(randomKey);

  const trips = useQuery({
    queryKey: ["trips", from?.id, to?.id, date],
    queryFn: () => apiFetch<TripDTO[]>("/trips/search", { query: { from: from?.id, to: to?.id, date } }),
    enabled: !!from && !!to,
    refetchInterval: 30_000,
  });

  const otherNames = Array.from({ length: seats - 1 }, (_, i) => others[i] ?? "");

  const book = useMutation({
    mutationFn: (input: { passengerPhone: string; payerPhone: string }) =>
      apiFetch<BookingDTO>("/bookings", {
        method: "POST",
        headers: { "x-idempotency-key": idempotencyKey },
        body: {
          tripId: trip?.id,
          seats,
          passengerPhone: input.passengerPhone,
          payerPhone: input.payerPhone,
          passengerName: name.trim() || null,
          // One name per seat when several are booked; a single seat keeps the name optional.
          passengerNames: seats > 1 ? [name.trim(), ...otherNames.map((n) => n.trim())] : undefined,
        },
      }),
    onSuccess: (booking) => setBookingId(booking.id),
    onError: (err) => {
      setError(errorMessage(err, t));
      setIdempotencyKey(randomKey());
    },
  });

  const reset = () => {
    setTrip(null);
    setPhone("");
    setName("");
    setPayer("");
    setSeats(1);
    setOthers([]);
    setError(null);
    setBookingId(null);
    setIdempotencyKey(randomKey());
  };

  if (bookingId) return <BookingResult id={bookingId} onDone={reset} />;

  if (trip) {
    const total = trip.priceRwf * seats;
    const submit = () => {
      setError(null);
      const passengerPhone = normalizeRwPhone(phone);
      if (!passengerPhone) return setError(t("errors.PHONE_INVALID"));
      const payerPhone = payer.trim() ? normalizeRwPhone(payer) : passengerPhone;
      if (!payerPhone || !networkOf(payerPhone)) return setError(t("errors.PHONE_NOT_MOBILE_MONEY"));
      if (seats > 1 && [name, ...otherNames].some((n) => n.trim().length < 2)) {
        return setError(t("desk.sell.namesRequired"));
      }
      book.mutate({ passengerPhone, payerPhone });
    };
    return (
      <div className="space-y-5 pt-3">
        <h1 className="text-xl font-bold">{t("agentPortal.book.title")}</h1>
        <section className="rounded-2xl bg-canvas p-5">
          <p className="font-semibold">
            {trip.company.name}{" "}
            <span className="font-mono text-sm font-normal text-muted">{trip.plateNumber}</span>
          </p>
          <p className="mt-1 text-lg">
            {formatClock(trip.departureAt)} · {trip.origin.name} → {trip.destination.name}
          </p>
          <p className="text-sm text-muted">{formatDayLabel(date, locale, t, today)}</p>
          <Button variant="link" className="mt-1" onClick={() => setTrip(null)}>
            {t("agentPortal.book.change")}
          </Button>
        </section>
        <div className="space-y-1.5">
          <Label htmlFor={phoneId}>{t("agentPortal.book.passengerPhone")}</Label>
          <PhoneInput
            id={phoneId}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="788 123 456"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={nameId}>
            {seats > 1 ? t("booking.otherTraveler", { n: 1 }) : t("agentPortal.book.passengerName")}
          </Label>
          <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={payerId}>{t("agentPortal.book.payer")}</Label>
          <PhoneInput
            id={payerId}
            value={payer}
            onChange={(e) => setPayer(e.target.value)}
            placeholder={phone || "788 123 456"}
          />
          <p className="text-sm text-muted">{t("agentPortal.book.payerHint")}</p>
        </div>
        <div className="flex items-center justify-between">
          <span className="font-medium">{t("agentPortal.book.seats")}</span>
          <Stepper
            value={seats}
            onChange={setSeats}
            max={Math.max(1, Math.min(MAX_PLACES_PER_BOOKING, trip.seatsAvailable))}
            decreaseLabel={t("booking.decrease")}
            increaseLabel={t("booking.increase")}
          />
        </div>
        {otherNames.map((value, i) => (
          <div key={i} className="space-y-1.5">
            <Label htmlFor={`${nameId}-${i + 2}`}>{t("booking.otherTraveler", { n: i + 2 })}</Label>
            <Input
              id={`${nameId}-${i + 2}`}
              value={value}
              onChange={(e) => {
                const next = [...otherNames];
                next[i] = e.target.value;
                setOthers(next);
              }}
              autoComplete="off"
            />
          </div>
        ))}
        <p className="text-sm text-muted">{t("booking.holdNotice")}</p>
        {error ? <Alert tone="error" title={error} /> : null}
        <Button size="xl" block loading={book.isPending} onClick={submit}>
          {t("agentPortal.book.pay", { amount: formatRwf(total) })}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pt-3">
      <h1 className="text-xl font-bold">{t("agentPortal.book.title")}</h1>
      <div className="relative divide-y divide-line rounded-2xl bg-canvas">
        <PlaceButton label={t("agentPortal.book.from")} place={from} onClick={() => setPicking("from")} />
        <PlaceButton label={t("agentPortal.book.to")} place={to} onClick={() => setPicking("to")} />
        <button
          type="button"
          aria-label={t("home.swap")}
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          className="absolute right-4 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-paper"
        >
          <ArrowDownUp className="size-5" aria-hidden />
        </button>
      </div>
      <div className="flex gap-2 overflow-x-auto scrollbar-none" role="tablist" aria-label={t("common.date")}>
        {Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => (
          <button
            key={d}
            type="button"
            role="tab"
            aria-selected={d === date}
            onClick={() => setDate(d)}
            className={cn(
              "shrink-0 rounded-card border px-3 py-1.5 text-sm font-medium",
              d === date ? "border-ink bg-ink text-white" : "border-line text-muted hover:text-ink",
            )}
          >
            {formatDayLabel(d, locale, t, today)}
          </button>
        ))}
      </div>

      {!from || !to ? null : trips.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : trips.data?.length ? (
        <div>
          {trips.data.map((tr) => (
            <TripCard key={tr.id} trip={tr} travelers={1} onSelect={setTrip} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<BusFront className="size-5" />} title={t("agentPortal.book.noTrips")} />
      )}

      <LocationPicker
        open={picking !== null}
        onOpenChange={(open) => !open && setPicking(null)}
        title={picking === "to" ? t("agentPortal.book.to") : t("agentPortal.book.from")}
        exclude={picking === "to" ? from?.id : to?.id}
        // Only journeys a bus may make (a RURA fare exists); the destinations reachable from From.
        journeys={picking === "to" ? { from } : {}}
        onSelect={(place) => {
          if (picking === "to") return setTo(place);
          setFrom(place);
          if (to && !isJourney(reach, place.id, to.id)) setTo(null);
        }}
      />
    </div>
  );
}

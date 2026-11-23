"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useId, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { FlowHeader, SectionLabel, StickyAction } from "@/components/passenger/shell";
import { viaLabel } from "@/components/passenger/trip";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dot, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Stepper } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { rememberGuestBooking } from "@/lib/guest-bookings";
import { useI18n } from "@/lib/i18n";
import { randomKey } from "@/lib/utils";
import { MAX_PLACES_PER_BOOKING } from "@/shared/constants";
import { formatRwf, networkOf, normalizeRwPhone } from "@/shared/money";
import { formatClock, formatDuration } from "@/shared/time";
import type { BookingDTO, GuestBookingDTO, TripDTO } from "@/shared/types";

const inlineInput =
  "mt-0.5 w-full bg-transparent text-[17px] text-ink placeholder:text-faint focus:outline-none aria-[invalid=true]:text-error-ink";

/**
 * Review the trip, then pay with Mobile Money: the lowest free seats are held for 60 seconds (SRS 4.2).
 * No account is needed: without one, the passenger is known by the number that pays, as on USSD.
 */
function ReviewBooking() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { tripId } = useParams<{ tripId: string }>() ?? { tripId: "" };
  const params = useSearchParams() ?? new URLSearchParams();
  const { user, status } = useAuth();
  const nameId = useId();
  const payerId = useId();

  const trip = useQuery({ queryKey: ["trip", tripId], queryFn: () => apiFetch<TripDTO>(`/trips/${tripId}`) });
  const [seats, setSeats] = useState(
    Math.min(MAX_PLACES_PER_BOOKING, Math.max(1, Math.trunc(Number(params.get("travelers"))) || 1)),
  );
  const [name, setName] = useState("");
  // The other travellers' names, for their own tickets (travellers 2, 3…); optional.
  const [others, setOthers] = useState<string[]>([]);
  const [payer, setPayer] = useState("");
  const [fieldError, setFieldError] = useState<"name" | "payer" | `other-${number}` | null>(null);
  // One key per attempt: if the request is retried after a network error, it can't charge twice (SRS 3.3).
  const [idempotencyKey, setIdempotencyKey] = useState(randomKey);

  // Never more places than the bus has free.
  const free = trip.data?.seatsAvailable;
  useEffect(() => {
    if (free !== undefined) setSeats((s) => Math.max(1, Math.min(s, free, MAX_PLACES_PER_BOOKING)));
  }, [free]);

  useEffect(() => {
    if (!user) return;
    setName((v) => v || user.name || "");
    setPayer((v) => v || (user.phone ? user.phone.replace("+250", "0") : ""));
  }, [user]);

  const book = useMutation({
    mutationFn: async () => {
      const request = {
        method: "POST" as const,
        headers: { "x-idempotency-key": idempotencyKey },
        body: {
          tripId,
          seats,
          payerPhone: payer,
          passengerName: name.trim() || null,
          // One name per seat, in seat order: the booker first, then each other traveller.
          passengerNames:
            seats > 1
              ? [name.trim(), ...Array.from({ length: seats - 1 }, (_, i) => others[i]?.trim() || null)]
              : undefined,
        },
      };
      if (status === "authenticated") return (await apiFetch<BookingDTO>("/bookings", request)).id;
      const guest = await apiFetch<GuestBookingDTO>("/bookings/guest", request);
      rememberGuestBooking({ id: guest.booking.id, token: guest.token });
      return guest.booking.id;
    },
    onSuccess: (bookingId) => router.push(`/tickets/${bookingId}`),
    // A refused checkout is final; the next attempt is a new payment.
    onError: () => setIdempotencyKey(randomKey()),
  });

  if (trip.isLoading) return <PageLoader />;
  if (!trip.data) {
    return (
      <>
        <FlowHeader title={t("booking.title")} />
        <EmptyState
          title={t("booking.tripUnavailable")}
          action={<ButtonLink href="/">{t("booking.bookAnother")}</ButtonLink>}
        />
      </>
    );
  }
  const tr = trip.data;
  const maxSeats = Math.max(1, Math.min(MAX_PLACES_PER_BOOKING, tr.seatsAvailable));
  const total = tr.priceRwf * seats;

  const submit = () => {
    setFieldError(null);
    if (name.trim().length < 2) return setFieldError("name");
    for (let i = 0; i < seats - 1; i++) {
      const other = others[i]?.trim() ?? "";
      if (other.length === 1) return setFieldError(`other-${i}`);
    }
    const phone = normalizeRwPhone(payer);
    if (!phone || !networkOf(phone)) return setFieldError("payer");
    book.mutate();
  };

  return (
    <div className="min-h-dvh pb-32">
      <FlowHeader title={t("booking.title")} />
      <main className="space-y-8 px-6 py-6">
        <section className="rounded-2xl bg-canvas p-6">
          <p className="flex items-center gap-2 font-semibold">
            <CompanyLogo name={tr.company.name} url={tr.company.logoUrl} size={28} />
            {tr.company.name}
            <span className="ml-2 font-mono text-sm font-normal text-muted">{tr.plateNumber}</span>
          </p>
          <div className="mt-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-3xl font-bold tabular">{formatClock(tr.departureAt)}</p>
              <p className="text-[15px] text-muted">{tr.origin.name}</p>
            </div>
            <div className="flex flex-1 flex-col items-center pt-2 text-sm text-faint">
              <span>{tr.durationMinutes ? formatDuration(tr.durationMinutes) : ""}</span>
              <span className="my-1 h-px w-full bg-faint" aria-hidden />
              <span>{viaLabel(tr, t)}</span>
            </div>
            <div className="text-right">
              <p className="text-3xl font-bold tabular">{tr.arrivalAt ? formatClock(tr.arrivalAt) : "—"}</p>
              <p className="text-[15px] text-muted">{tr.destination.name}</p>
            </div>
          </div>
          <p className="mt-5 flex items-center gap-2 text-[15px] text-muted">
            <CalendarDays className="size-5" aria-hidden />
            {formatDate(tr.departureAt, locale, { weekday: "short" })}
          </p>
        </section>

        <section>
          <SectionLabel>{t("booking.places")}</SectionLabel>
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-canvas px-5 py-4">
            <div>
              <p className="text-[17px]">{t("common.places", { count: seats })}</p>
              <Dot tone={tr.seatsAvailable <= 5 ? "warning" : "success"}>
                {t("booking.available", { count: tr.seatsAvailable })}
              </Dot>
            </div>
            <Stepper
              value={seats}
              onChange={setSeats}
              max={maxSeats}
              decreaseLabel={t("booking.decrease")}
              increaseLabel={t("booking.increase")}
            />
          </div>
          <p className="mt-2 text-sm text-muted">{t("booking.seatsAuto")}</p>
        </section>

        <section>
          <SectionLabel>{t("booking.travelerDetails")}</SectionLabel>
          <div className="divide-y divide-line rounded-2xl bg-canvas">
            <div className="px-5 py-3.5">
              <label htmlFor={nameId} className="block text-sm text-faint">
                {t("booking.fullName")}
              </label>
              <input
                id={nameId}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                placeholder={t("auth.namePlaceholder")}
                aria-invalid={fieldError === "name"}
                className={inlineInput}
              />
            </div>
            {Array.from({ length: seats - 1 }, (_, i) => (
              <div key={`traveler-${i + 2}`} className="px-5 py-3.5">
                <label htmlFor={`${nameId}-${i}`} className="block text-sm text-faint">
                  {t("booking.otherTraveler", { n: i + 2 })}
                </label>
                <input
                  id={`${nameId}-${i}`}
                  value={others[i] ?? ""}
                  onChange={(e) =>
                    setOthers((list) => {
                      const next = [...list];
                      next[i] = e.target.value;
                      return next;
                    })
                  }
                  autoComplete="off"
                  placeholder={t("booking.otherTravelerPlaceholder")}
                  aria-invalid={fieldError === `other-${i}`}
                  className={inlineInput}
                />
              </div>
            ))}
            <div className="px-5 py-3.5">
              <label htmlFor={payerId} className="block text-sm text-faint">
                {t("booking.payer")}
              </label>
              <input
                id={payerId}
                value={payer}
                onChange={(e) => setPayer(e.target.value)}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="078 812 3456"
                aria-invalid={fieldError === "payer"}
                className={inlineInput}
              />
              <p
                className={fieldError === "payer" ? "mt-1 text-sm text-error-ink" : "mt-1 text-sm text-muted"}
              >
                {fieldError === "payer" ? t("errors.PHONE_NOT_MOBILE_MONEY") : t("booking.payerHint")}
              </p>
            </div>
          </div>
          {status === "anonymous" ? (
            <p className="mt-3 text-sm text-muted">
              {t("booking.guestNote")}{" "}
              <Link
                href={`/auth/login?next=${encodeURIComponent(`/book/${tripId}?travelers=${seats}`)}`}
                className="font-semibold text-ink underline underline-offset-4"
              >
                {t("auth.haveAccount")} {t("common.signIn")}
              </Link>
            </p>
          ) : null}
        </section>

        <section>
          <SectionLabel>{t("booking.price")}</SectionLabel>
          <div className="flex items-center justify-between border-b border-line pb-3 text-[17px] text-muted">
            <span>{t("booking.ticketLine", { count: seats })}</span>
            <span className="tabular text-ink">{formatRwf(tr.priceRwf * seats)}</span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-xl font-bold">{t("booking.total")}</span>
            <span className="text-2xl font-bold tabular">{formatRwf(total)}</span>
          </div>
          <p className="mt-3 text-sm text-muted">{t("booking.holdNotice")}</p>
        </section>

        {book.error ? (
          <p className="text-sm text-error-ink" role="alert">
            {errorMessage(book.error, t)}
          </p>
        ) : null}
      </main>

      <StickyAction>
        <Button
          size="xl"
          block
          onClick={submit}
          loading={book.isPending}
          disabled={tr.seatsAvailable === 0 || status === "loading"}
        >
          {t("booking.payNow", { amount: formatRwf(total) })}
        </Button>
      </StickyAction>
    </div>
  );
}

export default function BookPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ReviewBooking />
    </Suspense>
  );
}

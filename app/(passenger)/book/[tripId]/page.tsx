"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, Phone, QrCode, UserRound } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, type ReactNode, Suspense, useEffect, useId, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { FlowHeader, SectionLabel, StickyAction } from "@/components/passenger/shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState, PageLoader } from "@/components/ui/feedback";
import { Stepper } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { rememberGuestBooking } from "@/lib/guest-bookings";
import { useI18n } from "@/lib/i18n";
import { cn, homeForRole, randomKey } from "@/lib/utils";
import { MAX_PLACES_PER_BOOKING } from "@/shared/constants";
import { formatRwf, networkOf, normalizeRwPhone } from "@/shared/money";
import { formatClock, formatDuration } from "@/shared/time";
import type { BookingDTO, GuestBookingDTO, TripDTO } from "@/shared/types";

/** A clearly drawn text box with an icon at its start, so it is plain where to type. */
function IconInput({
  icon,
  invalid,
  className,
  ...props
}: ComponentProps<"input"> & { icon: ReactNode; invalid?: boolean }) {
  return (
    <div
      className={cn(
        "flex h-12 items-center gap-3 rounded-input border bg-paper px-3.5 transition-colors focus-within:border-ink focus-within:ring-2 focus-within:ring-black/10",
        invalid ? "border-error-ink" : "border-line",
        className,
      )}
    >
      <span className="shrink-0 text-muted [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      <input
        {...props}
        aria-invalid={invalid}
        className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-ink placeholder:text-faint focus:outline-none"
      />
    </div>
  );
}

/** One line of the summary: what on the left, the value on the right. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <dt className="shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[15px] font-semibold">{children}</dd>
    </div>
  );
}

const STEPS = ["passengers", "summary", "pay"] as const;
type Step = (typeof STEPS)[number];

interface Draft {
  seats: number;
  names: string[];
  payer: string;
}

/** The booking being filled in, kept on this device so steps, back and reload keep it. */
function useDraft(tripId: string): [Draft, (change: Partial<Draft>) => void] {
  const key = `fika_book_${tripId}`;
  const [draft, setDraft] = useState<Draft>({ seats: 1, names: [""], payer: "" });
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as Draft | null;
      if (saved && Array.isArray(saved.names)) setDraft(saved);
    } catch {
      // Nothing saved.
    }
  }, [key]);
  const update = (change: Partial<Draft>) =>
    setDraft((d) => {
      const next = { ...d, ...change };
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage blocked: the draft lives as long as the page.
      }
      return next;
    });
  return [draft, update];
}

/**
 * Booking in three screens: the travellers and their names, an e-ticket summary to confirm, then
 * Mobile Money. The lowest free seats are held for 60 seconds only once the passenger pays (SRS 4.2).
 * No account is needed: without one, the passenger is known by the number that pays, as on USSD.
 */
function Booking() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { tripId } = useParams<{ tripId: string }>() ?? { tripId: "" };
  const params = useSearchParams() ?? new URLSearchParams();
  const asked = params.get("step");
  const step: Step = STEPS.includes(asked as Step) ? (asked as Step) : "passengers";
  const { user, status, signOut } = useAuth();
  // Staff, agents and admins share this browser session but can't buy passenger tickets (SRS 2.2):
  // say so before the passenger fills anything in, not when the payment is refused.
  const wrongAccount = status === "authenticated" && !!user && user.role !== "passenger";
  const payerId = useId();
  const nameId = useId();

  const trip = useQuery({ queryKey: ["trip", tripId], queryFn: () => apiFetch<TripDTO>(`/trips/${tripId}`) });
  const [draft, update] = useDraft(tripId);
  const [fieldError, setFieldError] = useState<`name-${number}` | "payer" | null>(null);
  // One key per attempt: if the request is retried after a network error, it can't charge twice (SRS 3.3).
  const [idempotencyKey, setIdempotencyKey] = useState(randomKey);

  // Never more travellers than the bus has free seats.
  const free = trip.data?.seatsAvailable;
  const maxSeats = Math.max(1, Math.min(MAX_PLACES_PER_BOOKING, free ?? MAX_PLACES_PER_BOOKING));
  const seats = Math.min(draft.seats, maxSeats);
  const names = Array.from({ length: seats }, (_, i) => draft.names[i] ?? "");

  // A signed-in passenger is the first traveller and pays with their number, unless they change it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: fill once the account is known
  useEffect(() => {
    if (!user || user.role !== "passenger") return;
    if (!draft.names[0]) update({ names: [user.name ?? "", ...draft.names.slice(1)] });
    if (!draft.payer && user.phone) update({ payer: user.phone.replace("+250", "0") });
  }, [user]);

  const namesValid = names.every((n) => n.trim().length >= 2);
  // The summary and payment need the travellers' names: a deep link without them starts over.
  useEffect(() => {
    if (step !== "passengers" && trip.data && !namesValid) router.replace(`/book/${tripId}`);
  }, [step, trip.data, namesValid, router, tripId]);

  const book = useMutation({
    mutationFn: async () => {
      const request = {
        method: "POST" as const,
        headers: { "x-idempotency-key": idempotencyKey },
        body: {
          tripId,
          seats,
          payerPhone: draft.payer,
          passengerName: names[0].trim(),
          // One name per seat, in seat order.
          passengerNames: names.map((n) => n.trim()),
        },
      };
      if (status === "authenticated" && !wrongAccount)
        return (await apiFetch<BookingDTO>("/bookings", request)).id;
      const guest = await apiFetch<GuestBookingDTO>("/bookings/guest", request);
      rememberGuestBooking({ id: guest.booking.id, token: guest.token });
      return guest.booking.id;
    },
    onSuccess: (bookingId) => {
      try {
        sessionStorage.removeItem(`fika_book_${tripId}`);
      } catch {
        // Nothing to clear.
      }
      router.push(`/tickets/${bookingId}`);
    },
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
  const total = tr.priceRwf * seats;
  const go = (next: Step) => router.push(`/book/${tripId}?step=${next}`);
  const titles: Record<Step, string> = {
    passengers: t("booking.stepPassengers"),
    summary: t("booking.stepSummary"),
    pay: t("booking.stepPayment"),
  };

  const setSeats = (n: number) => {
    const next = [...draft.names];
    while (next.length < n) next.push("");
    update({ seats: n, names: next });
  };
  const setName = (i: number, value: string) => {
    const next = [...names];
    next[i] = value;
    update({ names: next });
    if (fieldError === `name-${i}`) setFieldError(null);
  };

  const toSummary = () => {
    setFieldError(null);
    const missing = names.findIndex((n) => n.trim().length < 2);
    if (missing >= 0) return setFieldError(`name-${missing}`);
    go("summary");
  };
  const pay = () => {
    setFieldError(null);
    const phone = normalizeRwPhone(draft.payer);
    if (!phone || !networkOf(phone)) return setFieldError("payer");
    book.mutate();
  };

  return (
    <div className="min-h-dvh pb-32">
      <FlowHeader
        title={titles[step]}
        subtitle={t("booking.stepOf", { n: STEPS.indexOf(step) + 1, total: STEPS.length })}
      />
      <main className="space-y-8 px-6 py-6">
        {wrongAccount && user ? (
          <section role="alert" className="rounded-2xl border border-line bg-canvas px-5 py-4">
            <div className="flex gap-3">
              <CircleAlert className="mt-0.5 size-5 shrink-0 text-error-ink" aria-hidden />
              <div className="min-w-0">
                <p className="text-[15px] font-semibold">
                  {t("booking.wrongAccountTitle", {
                    name: user.name ?? user.email ?? user.phone ?? "",
                    role: t(`statuses.role.${user.role}`),
                  })}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {t("booking.wrongAccountBody", { role: t(`statuses.role.${user.role}`) })}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void signOut()}>
                    {t("booking.signOutContinue")}
                  </Button>
                  <ButtonLink size="sm" variant="outline" href={homeForRole(user.role)}>
                    {t("booking.openWorkspace")}
                  </ButtonLink>
                </div>
              </div>
            </div>
          </section>
        ) : null}
        {step === "passengers" ? (
          <>
            <section className="flex items-center justify-between gap-4 rounded-2xl bg-canvas px-5 py-4">
              <div>
                <p className="text-[17px] font-semibold">{t("common.places", { count: seats })}</p>
                <p className="text-sm text-muted">{t("booking.available", { count: tr.seatsAvailable })}</p>
              </div>
              <Stepper
                value={seats}
                onChange={setSeats}
                max={maxSeats}
                decreaseLabel={t("booking.decrease")}
                increaseLabel={t("booking.increase")}
              />
            </section>

            <section>
              <SectionLabel>{t("booking.travelerDetails")}</SectionLabel>
              <div className="space-y-4">
                {names.map((value, i) => (
                  // One field per traveller: they come and go with the number above.
                  <div key={`traveler-${i + 1}`}>
                    <label htmlFor={`${nameId}-${i}`} className="mb-1.5 block text-sm font-medium">
                      {t("booking.otherTraveler", { n: i + 1 })}
                    </label>
                    <IconInput
                      id={`${nameId}-${i}`}
                      icon={<UserRound />}
                      value={value}
                      onChange={(e) => setName(i, e.target.value)}
                      autoComplete={i === 0 ? "name" : "off"}
                      invalid={fieldError === `name-${i}`}
                    />
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : null}

        {step === "summary" ? (
          <section className="overflow-hidden rounded-2xl border border-line shadow-sm">
            {/* The e-ticket to be, as it will be issued. */}
            <div className="bg-ink px-5 py-5 text-white">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-lg font-semibold">{tr.origin.name}</p>
                <ArrowRight className="size-5 shrink-0 text-neutral-400" aria-hidden />
                <p className="min-w-0 truncate text-right text-lg font-semibold">{tr.destination.name}</p>
              </div>
              <p className="mt-2 text-center text-sm text-neutral-300">
                {formatDate(tr.departureAt, locale, { weekday: "short" })}
              </p>
            </div>
            <dl className="divide-y divide-line bg-paper px-5">
              <Row label={t("ticket.operator")}>
                <span className="inline-flex items-center gap-2">
                  <CompanyLogo name={tr.company.name} url={tr.company.logoUrl} size={20} />
                  {tr.company.name}
                </span>
              </Row>
              <Row label={t("ticket.plate")}>
                <span className="font-mono">{tr.plateNumber}</span>
              </Row>
              <Row label={t("ticket.departure")}>{formatClock(tr.departureAt)}</Row>
              <Row label={t("booking.arrival")}>{tr.arrivalAt ? formatClock(tr.arrivalAt) : "—"}</Row>
              {tr.durationMinutes ? (
                <Row label={t("booking.duration")}>{formatDuration(tr.durationMinutes)}</Row>
              ) : null}
              <Row label={t("booking.travelers")}>
                <ul className="space-y-1">
                  {names.map((n, i) => (
                    <li key={`summary-${i + 1}`}>{n.trim()}</li>
                  ))}
                </ul>
              </Row>
              <Row label={t("ticket.fare")}>
                <span className="tabular">
                  {seats} × {formatRwf(tr.priceRwf)}
                </span>
              </Row>
              <div className="flex items-center justify-between gap-4 py-4">
                <dt className="text-lg font-bold">{t("booking.total")}</dt>
                <dd className="text-2xl font-bold tabular">{formatRwf(total)}</dd>
              </div>
            </dl>
            {/* The real QR is on the ticket once paid; a code before that would not scan. */}
            <div className="flex items-center gap-4 border-t border-dashed border-line bg-canvas px-5 py-4">
              <span className="flex size-16 shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-line bg-paper text-faint">
                <QrCode className="size-8" aria-hidden />
              </span>
              <p className="text-sm text-muted">{t("booking.qrAfterPayment")}</p>
            </div>
          </section>
        ) : null}

        {step === "pay" ? (
          <>
            <section className="flex items-center justify-between rounded-2xl bg-canvas px-5 py-4">
              <span className="text-[15px] text-muted">{t("booking.ticketLine", { count: seats })}</span>
              <span className="text-2xl font-bold tabular">{formatRwf(total)}</span>
            </section>
            <section>
              <div>
                <label htmlFor={payerId} className="mb-1.5 block text-sm font-medium">
                  {t("booking.payer")}
                </label>
                <IconInput
                  id={payerId}
                  icon={<Phone />}
                  value={draft.payer}
                  onChange={(e) => {
                    update({ payer: e.target.value });
                    if (fieldError === "payer") setFieldError(null);
                  }}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="078 812 3456"
                  invalid={fieldError === "payer"}
                />
                {fieldError === "payer" ? (
                  <p className="mt-1.5 text-sm text-error-ink">{t("errors.PHONE_NOT_MOBILE_MONEY")}</p>
                ) : null}
              </div>
              {status === "anonymous" ? (
                <p className="mt-3 text-sm text-muted">
                  <Link
                    href={`/auth/login?next=${encodeURIComponent(`/book/${tripId}?step=pay`)}`}
                    className="font-semibold text-ink underline underline-offset-4"
                  >
                    {t("auth.haveAccount")} {t("common.signIn")}
                  </Link>
                </p>
              ) : null}
              <p className="mt-4 text-sm text-muted">{t("booking.holdNotice")}</p>
            </section>
            {book.error ? (
              <p className="text-sm text-error-ink" role="alert">
                {errorMessage(book.error, t)}
              </p>
            ) : null}
          </>
        ) : null}
      </main>

      <StickyAction>
        {step === "passengers" ? (
          <Button size="xl" block onClick={toSummary} disabled={tr.seatsAvailable === 0}>
            {t("booking.continue")}
          </Button>
        ) : step === "summary" ? (
          <Button size="xl" block onClick={() => go("pay")}>
            {t("booking.toPayment")}
          </Button>
        ) : (
          <Button
            size="xl"
            block
            onClick={pay}
            loading={book.isPending}
            disabled={tr.seatsAvailable === 0 || status === "loading" || wrongAccount}
          >
            {t("booking.payNow", { amount: formatRwf(total) })}
          </Button>
        )}
      </StickyAction>
    </div>
  );
}

export default function BookPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Booking />
    </Suspense>
  );
}

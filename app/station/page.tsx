"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Printer, Smartphone } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { PrintArea, type PrintContent, type PrintJob, ticketsOfBooking } from "@/components/station/print";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Input, Label, PhoneInput, Stepper } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { announceQueueChange, cachedTrips, cacheTrips, enqueueSale } from "@/lib/desk-offline";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { cn, randomKey } from "@/lib/utils";
import { MAX_PLACES_PER_BOOKING } from "@/shared/constants";
import { formatRwf, networkOf, normalizeRwPhone } from "@/shared/money";
import { formatClock, kigaliDate } from "@/shared/time";
import type { BookingDTO, CompanyTripDTO, DeskSaleResultDTO, TicketCheckDTO } from "@/shared/types";

// Selling at the desk (SRS 2.1): keyboard first. ↑ ↓ pick a departure, type the passenger's phone,
// Enter sells for cash and prints the tickets. Offline, the sale goes to the local queue and a
// provisional receipt prints (SRS 3.5).

const isNetwork = (err: unknown) => err instanceof ApiError && err.code === "NETWORK";

/** The day's departures, from the API or, offline, from the copy kept on this device. */
function useDeskTrips(date: string) {
  return useQuery({
    queryKey: ["desk", "trips", date],
    queryFn: async () => {
      try {
        const trips = await apiFetch<CompanyTripDTO[]>("/desk/trips", { query: { date } });
        cacheTrips(date, trips);
        return trips;
      } catch (err) {
        const cached = isNetwork(err) ? cachedTrips(date) : null;
        if (cached) return cached;
        throw err;
      }
    },
    refetchInterval: 30_000,
  });
}

async function waitForPayment(id: string): Promise<BookingDTO> {
  for (let i = 0; i < 40; i++) {
    const booking = await apiFetch<BookingDTO>(`/bookings/${id}`);
    if (booking.status !== "pending_payment") return booking;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return apiFetch<BookingDTO>(`/bookings/${id}`);
}

export default function SellPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const today = kigaliDate();
  const trips = useDeskTrips(today);
  const phoneId = useId();
  const nameId = useId();
  const phoneRef = useRef<HTMLInputElement>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [seats, setSeats] = useState(1);
  // The names of travellers 2, 3, …: each paper ticket carries its own traveller's name.
  const [others, setOthers] = useState<string[]>([]);
  const [job, setJob] = useState<PrintJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upcoming = (trips.data ?? []).filter(
    (trip) =>
      (trip.status === "scheduled" || trip.status === "boarding") &&
      new Date(trip.departureAt).getTime() > Date.now(),
  );
  const selected = upcoming.find((trip) => trip.id === selectedId) ?? upcoming[0] ?? null;
  const total = (selected?.priceRwf ?? 0) * seats;
  const maxSeats = Math.max(1, Math.min(MAX_PLACES_PER_BOOKING, selected?.seats.available ?? 1));
  const otherNames = Array.from({ length: seats - 1 }, (_, i) => others[i] ?? "");
  /** One name per seat when several are sold; none sent for a single seat (the name stays optional). */
  const passengerNames = () => (seats > 1 ? [name.trim(), ...otherNames.map((n) => n.trim())] : undefined);

  // ↑ ↓ move through the departures from anywhere on the page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (!upcoming.length) return;
      event.preventDefault();
      const index = Math.max(
        0,
        upcoming.findIndex((trip) => trip.id === selected?.id),
      );
      const next =
        event.key === "ArrowDown" ? Math.min(upcoming.length - 1, index + 1) : Math.max(0, index - 1);
      setSelectedId(upcoming[next].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [upcoming, selected]);

  const reset = () => {
    setPhone("");
    setName("");
    setSeats(1);
    setOthers([]);
    setError(null);
    phoneRef.current?.focus();
    void queryClient.invalidateQueries({ queryKey: ["desk"] });
  };

  const print = (content: PrintContent) => setJob({ ...content, id: Date.now() });

  const cash = useMutation({
    mutationFn: async (input: { trip: CompanyTripDTO; phone: string }) => {
      const key = randomKey();
      const body = {
        tripId: input.trip.id,
        seats,
        passengerPhone: input.phone,
        passengerName: name.trim() || null,
        passengerNames: passengerNames(),
      };
      try {
        return await apiFetch<DeskSaleResultDTO>("/desk/sales", {
          method: "POST",
          headers: { "x-idempotency-key": key },
          body,
        });
      } catch (err) {
        if (!isNetwork(err)) throw err;
        // Offline: keep the sale on this device, with the same key in case the request did arrive.
        const queued = await enqueueSale({
          clientId: key,
          tripId: input.trip.id,
          seats,
          passengerPhone: input.phone,
          passengerName: name.trim() || null,
          passengerNames: body.passengerNames,
          amountRwf: input.trip.priceRwf * seats,
          label: `${formatClock(input.trip.departureAt)} ${input.trip.route.origin.name} → ${input.trip.route.destination.name}`,
        });
        announceQueueChange();
        return { status: "queued" as const, queued };
      }
    },
    onSuccess: (result) => {
      if (result.status === "issued") {
        print({ kind: "tickets", tickets: ticketsOfBooking(result.booking) });
        toast.success(t("desk.sell.sold", { count: result.booking.tickets.length }));
      } else if (result.status === "queued") {
        const q = result.queued;
        print({
          kind: "provisional",
          receipt: {
            label: q.label,
            seats: q.seats,
            passengerName: q.passengerName,
            passengerPhone: q.passengerPhone,
            amountRwf: q.amountRwf,
            clientId: q.clientId,
            hash: q.hash,
            recordedAt: q.recordedAt,
          },
        });
        toast.warning(t("desk.sell.soldOffline"));
      }
      reset();
    },
    onError: (err) => setError(errorMessage(err, t)),
  });

  const momo = useMutation({
    mutationFn: async (input: { trip: CompanyTripDTO; phone: string }) => {
      const booking = await apiFetch<BookingDTO>("/bookings", {
        method: "POST",
        headers: { "x-idempotency-key": randomKey() },
        body: {
          tripId: input.trip.id,
          seats,
          payerPhone: input.phone,
          passengerPhone: input.phone,
          passengerName: name.trim() || null,
          passengerNames: passengerNames(),
        },
      });
      const paid = await waitForPayment(booking.id);
      if (paid.status !== "confirmed") return { booking: paid, handedOver: [] as string[] };
      // The paper tickets are handed over now: redeem them so their SMS code can't be collected
      // again at a desk (SRS 4.4).
      const checks = await Promise.all(
        paid.tickets.map((ticket) =>
          apiFetch<TicketCheckDTO>("/tickets/check", {
            method: "POST",
            body: { code: ticket.ticketCode, redeem: true },
          }),
        ),
      );
      return { booking: paid, handedOver: checks.filter((c) => c.redeemed).map((c) => c.ticket?.id) };
    },
    onSuccess: ({ booking, handedOver }) => {
      if (booking.status === "confirmed") {
        const tickets = ticketsOfBooking({
          ...booking,
          tickets: booking.tickets.filter((ticket) => handedOver.includes(ticket.id)),
        });
        print({ kind: "tickets", tickets });
        toast.success(t("desk.sell.sold", { count: tickets.length }));
        reset();
      } else {
        setError(t("desk.sell.momoFailed"));
      }
    },
    onError: (err) => setError(isNetwork(err) ? t("desk.sell.offlineMomo") : errorMessage(err, t)),
  });

  const submit = (method: "cash" | "momo") => {
    setError(null);
    if (!selected) return setError(t("desk.sell.chooseTrip"));
    const normalized = normalizeRwPhone(phone);
    if (!normalized) return setError(t("errors.PHONE_INVALID"));
    if (method === "momo" && !networkOf(normalized)) return setError(t("errors.PHONE_NOT_MOBILE_MONEY"));
    // Several seats: every traveller is named, as on the passenger app.
    if (seats > 1 && [name, ...otherNames].some((n) => n.trim().length < 2)) {
      return setError(t("desk.sell.namesRequired"));
    }
    (method === "cash" ? cash : momo).mutate({ trip: selected, phone: normalized });
  };

  if (trips.isLoading) return <PageLoader />;
  const busy = cash.isPending || momo.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("desk.sell.title")}
        subtitle={t("desk.sell.subtitle", { station: user?.station?.name ?? "" })}
        actions={<span className="hidden text-sm text-muted md:inline">{t("desk.sell.keys")}</span>}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section
          aria-label={t("desk.sell.title")}
          className="overflow-hidden rounded-card border border-line bg-paper"
        >
          {trips.isError && !trips.data ? (
            <Alert tone="error" className="m-4" title={errorMessage(trips.error, t)} />
          ) : !upcoming.length ? (
            <EmptyState title={t("desk.sell.noTrips")} />
          ) : (
            <ul className="divide-y divide-line">
              {upcoming.map((trip) => {
                const active = trip.id === selected?.id;
                const full = trip.seats.available === 0;
                return (
                  <li key={trip.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(trip.id);
                        phoneRef.current?.focus();
                      }}
                      aria-pressed={active}
                      className={cn(
                        "flex w-full items-center gap-4 px-5 py-4 text-left transition-colors",
                        active ? "bg-ink text-white" : "hover:bg-canvas",
                      )}
                    >
                      <span className="w-16 text-2xl font-bold tabular">{formatClock(trip.departureAt)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-semibold">
                          {trip.route.destination.name}
                        </span>
                        <span className={cn("block text-sm", active ? "text-neutral-300" : "text-muted")}>
                          {trip.bus.plateNumber} · {formatRwf(trip.priceRwf)}
                        </span>
                      </span>
                      {full ? (
                        <Badge tone="error">{t("desk.sell.full")}</Badge>
                      ) : (
                        <span className="text-sm tabular">
                          {t("desk.sell.seatsFree", { count: trip.seats.available })}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <form
          className="space-y-4 rounded-card border border-line bg-paper p-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit("cash");
          }}
        >
          {selected ? (
            <p className="text-lg font-semibold">
              {formatClock(selected.departureAt)} · {selected.route.destination.name}
            </p>
          ) : (
            <p className="text-muted">{t("desk.sell.chooseTrip")}</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={phoneId}>{t("desk.sell.passengerPhone")}</Label>
            <PhoneInput
              id={phoneId}
              ref={phoneRef}
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ""))}
              placeholder="788 123 456"
              autoFocus
              className="h-13 text-lg"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={nameId}>
              {seats > 1 ? t("booking.otherTraveler", { n: 1 }) : t("desk.sell.passengerName")}
            </Label>
            <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t("desk.sell.seats")}</span>
            <Stepper
              value={seats}
              onChange={setSeats}
              max={maxSeats}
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
          <div className="flex items-center justify-between border-t border-line pt-4">
            <span className="text-lg font-semibold">{t("desk.sell.total")}</span>
            <span className="text-2xl font-bold tabular">{formatRwf(total)}</span>
          </div>
          {error ? <Alert tone="error" title={error} /> : null}
          {momo.isPending ? <Alert tone="info" title={t("desk.sell.waitingMomo")} /> : null}
          <Button type="submit" size="xl" block loading={cash.isPending} disabled={busy || !selected}>
            <Banknote aria-hidden />
            {t("desk.sell.cash", { amount: formatRwf(total) })}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            block
            loading={momo.isPending}
            disabled={busy || !selected}
            onClick={() => submit("momo")}
          >
            <Smartphone aria-hidden />
            {t("desk.sell.momo")}
          </Button>
          {job ? (
            <Button type="button" variant="ghost" block onClick={() => setJob({ ...job, id: Date.now() })}>
              <Printer aria-hidden />
              {t("desk.sell.printAgain")}
            </Button>
          ) : null}
        </form>
      </div>
      <PrintArea job={job} />
    </div>
  );
}

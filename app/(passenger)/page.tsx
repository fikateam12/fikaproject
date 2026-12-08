"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpDown, ChevronRight, Flag, MapPin, Package, Search, Ticket } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { isJourney, LocationPicker, useConnections, useLocations } from "@/components/location-picker";
import { PassengerShell, SectionLabel } from "@/components/passenger/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDayLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatClock, formatDuration, kigaliDate } from "@/shared/time";
import type { BookingDTO, LocationLite, PopularRouteDTO } from "@/shared/types";

export default function HomePage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { status, user } = useAuth();
  const today = kigaliDate();
  const { data: locations } = useLocations();
  const reach = useConnections();

  const [from, setFrom] = useState<LocationLite | null>(null);
  const [to, setTo] = useState<LocationLite | null>(null);
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Default departure: Kigali (Nyabugogo), the busiest bus park.
  useEffect(() => {
    if (!from && locations?.length) {
      const kigali =
        locations.find((l) => l.slug === "kigali" || l.slug.startsWith("kigali-")) ??
        locations.find((l) => l.isStation);
      if (kigali) setFrom({ id: kigali.id, slug: kigali.slug, name: kigali.name });
    }
  }, [locations, from]);

  const popular = useQuery({
    queryKey: ["popular"],
    queryFn: () => apiFetch<PopularRouteDTO[]>("/routes/popular"),
  });
  const bookings = useQuery({
    queryKey: ["bookings"],
    queryFn: () => apiFetch<BookingDTO[]>("/bookings"),
    enabled: status === "authenticated" && user?.type === "user",
  });
  const nextTrip = bookings.data
    ?.filter((b) => b.status === "confirmed" && new Date(b.trip.departureAt).getTime() > Date.now())
    .sort((a, b) => a.trip.departureAt.localeCompare(b.trip.departureAt))[0];

  const search = () => {
    if (!from || !to) return setError(t("home.chooseDestination"));
    if (from.id === to.id) return setError(t("home.sameLocation"));
    if (!isJourney(reach, from.id, to.id)) return setError(t("home.noJourney"));
    router.push(`/search?from=${from.slug}&to=${to.slug}`);
  };

  return (
    <PassengerShell>
      <h1 className="mb-6 mt-4 text-4xl font-bold tracking-tight">{t("home.whereTo")}</h1>

      {nextTrip ? (
        <Link
          href={`/tickets/${nextTrip.id}`}
          className="mb-5 flex items-center gap-4 rounded-2xl bg-ink p-4 text-white transition-opacity hover:opacity-95"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/10">
            <Ticket className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-neutral-300">{t("home.upcomingTrip")}</span>
            <span className="block truncate font-semibold">
              {nextTrip.trip.origin.name} → {nextTrip.trip.destination.name}
            </span>
            <span className="block text-sm text-neutral-300">
              {formatDayLabel(nextTrip.trip.departureAt.slice(0, 10), locale, t, today)} ·{" "}
              {formatClock(nextTrip.trip.departureAt)}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-neutral-400" aria-hidden />
        </Link>
      ) : null}

      <div className="relative rounded-2xl bg-canvas">
        {/* The trip from one place to the other, joining the two icons. */}
        <span
          className="absolute left-[39px] top-[58px] bottom-[58px] border-l-2 border-dotted border-faint"
          aria-hidden
        />
        <button
          type="button"
          onClick={() => setPicker("from")}
          className="relative flex w-full items-center gap-4 py-4 pl-5 pr-20 text-left"
        >
          {/* Where the client starts from. */}
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-paper shadow-sm">
            <MapPin className="size-5" strokeWidth={2.2} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted">
              {t("common.from")}
            </span>
            <span className={cn("block truncate text-lg font-medium", !from && "font-normal text-muted")}>
              {from?.name ?? t("home.selectOrigin")}
            </span>
          </span>
        </button>
        <div className="ml-[76px] mr-20 h-px bg-line" />
        <button
          type="button"
          onClick={() => setPicker("to")}
          className="relative flex w-full items-center gap-4 py-4 pl-5 pr-20 text-left"
        >
          {/* Where the client is going. */}
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-white shadow-sm">
            <Flag className="size-5" strokeWidth={2.2} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted">
              {t("common.to")}
            </span>
            <span className={cn("block truncate text-lg font-medium", !to && "font-normal text-muted")}>
              {to?.name ?? t("home.selectDestination")}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={t("home.swap")}
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          className="absolute right-5 top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-paper shadow-sm hover:bg-subtle"
        >
          <ArrowUpDown className="size-5" aria-hidden />
        </button>
      </div>

      {error ? (
        <p className="mt-3 text-sm text-error-ink" role="alert">
          {error}
        </p>
      ) : null}

      <Button size="xl" block className="mt-6" onClick={search}>
        <Search aria-hidden />
        {t("home.searchTrips")}
      </Button>

      <section className="mt-10">
        <Link
          href="/track"
          className="mb-8 flex items-center gap-4 rounded-card border border-line px-4 py-4 hover:bg-canvas"
        >
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-canvas">
            <Package className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 text-[17px]">{t("parcels.track.title")}</span>
          <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
        </Link>
        <SectionLabel>{t("home.popularRoutes")}</SectionLabel>
        {popular.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : (
          <ul>
            {(popular.data ?? []).map((r) => (
              <li key={`${r.origin.id}-${r.destination.id}`} className="border-b border-line last:border-b-0">
                <Link
                  href={`/search?from=${r.origin.slug}&to=${r.destination.slug}`}
                  className="flex items-center gap-4 py-4"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-canvas">
                    <ArrowRight className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px]">
                      {r.origin.name} → {r.destination.name}
                    </span>
                    {r.durationMinutes ? (
                      <span className="block text-[15px] text-faint">
                        {t("home.approxDuration", { duration: formatDuration(r.durationMinutes) })}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <LocationPicker
        open={picker === "from"}
        onOpenChange={(open) => !open && setPicker(null)}
        title={t("home.selectOrigin")}
        exclude={to?.id}
        journeys={{}}
        onSelect={(l) => {
          setFrom(l);
          // A destination no bus reaches from the new departure is cleared, to be chosen again.
          if (to && !isJourney(reach, l.id, to.id)) setTo(null);
          setError(null);
        }}
      />
      <LocationPicker
        open={picker === "to"}
        onOpenChange={(open) => !open && setPicker(null)}
        title={t("home.selectDestination")}
        exclude={from?.id}
        journeys={{ from }}
        onSelect={(l) => {
          setTo(l);
          setError(null);
        }}
      />
    </PassengerShell>
  );
}

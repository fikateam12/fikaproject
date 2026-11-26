"use client";

import { useQuery } from "@tanstack/react-query";
import { BusFront } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useLocations } from "@/components/location-picker";
import { FlowHeader } from "@/components/passenger/shell";
import { TripCard } from "@/components/passenger/trip";
import { Button } from "@/components/ui/button";
import { EmptyState, PageLoader, Skeleton } from "@/components/ui/feedback";
import { Chips } from "@/components/ui/segmented";
import { apiFetch } from "@/lib/api";
import { formatDayLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { addDays, kigaliDate } from "@/shared/time";
import type { TripDTO } from "@/shared/types";

type Sort = "earliest" | "latest";

function SearchResults() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams() ?? new URLSearchParams();
  const today = kigaliDate();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const [sort, setSort] = useState<Sort>("earliest");
  const { data: locations } = useLocations();

  const place = (slug: string) => locations?.find((l) => l.slug === slug);
  const name = (slug: string) => place(slug)?.name ?? slug;
  const fromId = place(from)?.id;
  const toId = place(to)?.id;

  // Every travel date with a trip on sale, from the earliest to the latest.
  const tripDates = useQuery({
    queryKey: ["trip-dates", fromId, toId],
    queryFn: () => apiFetch<string[]>("/trips/dates", { query: { from: fromId, to: toId } }),
    enabled: !!fromId && !!toId,
    staleTime: 60_000,
  });
  const available = (tripDates.data ?? []).filter((d) => d >= today);
  // The date is chosen here: the one in the link if valid, else the first date with trips.
  const asked = params.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked >= today ? asked : (available[0] ?? today);
  // Seat counts change as people book, so the list refreshes while the passenger chooses.
  const trips = useQuery({
    queryKey: ["trips", fromId, toId, date],
    queryFn: () => apiFetch<TripDTO[]>("/trips/search", { query: { from: fromId, to: toId, date } }),
    enabled: !!fromId && !!toId,
    refetchInterval: 30_000,
  });

  const visible = useMemo(() => {
    const list = [...(trips.data ?? [])].sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    return sort === "latest" ? list.reverse() : list;
  }, [trips.data, sort]);

  const days = available.length
    ? [...new Set([...available, date])].sort()
    : Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const nextAvailable = available.find((d) => d > date);

  const setDate = (next: string) => router.replace(`/search?from=${from}&to=${to}&date=${next}`);

  return (
    <div className="min-h-dvh pb-16">
      <FlowHeader
        backHref="/"
        title={`${name(from)} → ${name(to)}`}
        subtitle={formatDayLabel(date, locale, t, today)}
      />
      <div className="space-y-3 border-b border-line px-6 py-4">
        <div
          className="flex gap-2 overflow-x-auto scrollbar-none"
          role="tablist"
          aria-label={t("common.date")}
        >
          {days.map((d) => (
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
        <Chips<Sort>
          label={t("search.sortBy")}
          value={sort}
          onChange={setSort}
          options={[
            { value: "earliest", label: t("search.earliest") },
            { value: "latest", label: t("search.latest") },
          ]}
        />
      </div>

      <main className="px-6 pt-4">
        {!locations || trips.isLoading ? (
          <div className="space-y-4 py-6">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<BusFront className="size-5" />}
            title={t("search.noTrips")}
            action={
              nextAvailable ? (
                <Button variant="outline" onClick={() => setDate(nextAvailable)}>
                  {t("search.nextAvailable", { date: formatDayLabel(nextAvailable, locale, t, today) })}
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setDate(addDays(date, 1))}>
                  {t("search.tryNextDay")}
                </Button>
              )
            }
          />
        ) : (
          <div>
            {visible.map((trip) => (
              <TripCard key={trip.id} trip={trip} onSelect={(tr) => router.push(`/book/${tr.id}`)} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <SearchResults />
    </Suspense>
  );
}

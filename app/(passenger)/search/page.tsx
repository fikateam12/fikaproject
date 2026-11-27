"use client";

import { useQuery } from "@tanstack/react-query";
import { BusFront } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useLocations } from "@/components/location-picker";
import { FlowHeader } from "@/components/passenger/shell";
import { TripCard } from "@/components/passenger/trip";
import { EmptyState, PageLoader, Skeleton } from "@/components/ui/feedback";
import { Chips } from "@/components/ui/segmented";
import { apiFetch } from "@/lib/api";
import { formatDayLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { kigaliDate } from "@/shared/time";
import type { TripDTO } from "@/shared/types";

type Sort = "earliest" | "latest";

/** Today's buses between two stops (tickets are bought for the same day), earliest or latest first. */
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
  // Seat counts change as people book, so the list refreshes while the passenger chooses.
  const trips = useQuery({
    queryKey: ["trips", fromId, toId, today],
    queryFn: () => apiFetch<TripDTO[]>("/trips/search", { query: { from: fromId, to: toId, date: today } }),
    enabled: !!fromId && !!toId,
    refetchInterval: 30_000,
  });

  const visible = useMemo(() => {
    const list = [...(trips.data ?? [])].sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    return sort === "latest" ? list.reverse() : list;
  }, [trips.data, sort]);

  return (
    <div className="min-h-dvh pb-16">
      <FlowHeader
        backHref="/"
        title={`${name(from)} → ${name(to)}`}
        subtitle={formatDayLabel(today, locale, t, today)}
      />
      <div className="border-b border-line px-6 py-4">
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
          <EmptyState icon={<BusFront className="size-5" />} title={t("search.noTrips")} />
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

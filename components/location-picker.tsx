"use client";

import { useQuery } from "@tanstack/react-query";
import { Bus, MapPin, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { LocationConnectionsDTO, LocationDTO, LocationLite } from "@/shared/types";
import { Dialog } from "./ui/dialog";
import { EmptyState, Spinner } from "./ui/feedback";

export function useLocations() {
  return useQuery({
    queryKey: ["locations"],
    queryFn: () => apiFetch<LocationDTO[]>("/locations"),
    staleTime: 10 * 60_000,
  });
}

/**
 * The journeys that exist (stops with a RURA fare between them), as each stop's reachable stops.
 * null while loading or if it failed: the pickers then show every stop rather than block booking.
 */
export function useConnections(): Map<string, Set<string>> | null {
  const { data } = useQuery({
    queryKey: ["locations", "connections"],
    queryFn: () => apiFetch<LocationConnectionsDTO>("/locations/connections"),
    staleTime: 10 * 60_000,
  });
  return useMemo(() => {
    if (!data) return null;
    const reach = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      const set = reach.get(a) ?? new Set<string>();
      set.add(b);
      reach.set(a, set);
    };
    for (const [a, b] of data.pairs) {
      link(a, b);
      link(b, a);
    }
    return reach;
  }, [data]);
}

/** Whether a bus may go between the two stops; true while the journeys are unknown. */
export function isJourney(reach: Map<string, Set<string>> | null, a: string, b: string): boolean {
  return !reach || !!reach.get(a)?.has(b);
}

function normalise(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Bottom-sheet picker for bus parks and stops, with search (old names like "Butare" also match). */
export function LocationPicker({
  open,
  onOpenChange,
  title,
  onSelect,
  exclude,
  stationsOnly,
  journeys,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onSelect: (location: LocationLite) => void;
  exclude?: string | null;
  stationsOnly?: boolean;
  /**
   * Only places a bus may legally go to or from (a RURA fare exists). With `from`, only the places
   * reachable from that stop: the realistic destinations.
   */
  journeys?: { from?: LocationLite | null };
}) {
  const t = useT();
  const { data, isLoading } = useLocations();
  const reach = useConnections();
  const [query, setQuery] = useState("");
  const from = journeys?.from ?? null;

  const { stations, others, reachable } = useMemo(() => {
    const q = normalise(query.trim());
    const possible = (data ?? []).filter(
      (l) =>
        l.active &&
        l.id !== exclude &&
        (!stationsOnly || l.isStation) &&
        (!journeys || !reach || (from ? isJourney(reach, from.id, l.id) : reach.has(l.id))),
    );
    const list = possible.filter(
      (l) => !q || normalise(l.name).includes(q) || l.aliases.some((a) => normalise(a).includes(q)),
    );
    return {
      stations: list.filter((l) => l.isStation),
      others: list.filter((l) => !l.isStation).slice(0, q ? 40 : 25),
      reachable: possible.length,
    };
  }, [data, query, exclude, stationsOnly, journeys, reach, from]);

  const pick = (l: LocationDTO) => {
    onSelect({ id: l.id, slug: l.slug, name: l.name });
    onOpenChange(false);
    setQuery("");
  };

  const row = (l: LocationDTO, icon: React.ReactNode) => (
    <li key={l.id}>
      <button
        type="button"
        onClick={() => pick(l)}
        className="flex w-full items-center gap-3 rounded-card px-2 py-3 text-left hover:bg-subtle"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-card bg-subtle text-ink">
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium">{l.name}</span>
          {l.district ? <span className="block truncate text-sm text-muted">{l.district}</span> : null}
        </span>
      </button>
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} side="sheet" fill>
      {/* The search box stays in view while the list scrolls under it. */}
      <div className="sticky top-0 z-10 -mx-5 -mt-4 bg-paper px-5 pt-4 pb-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter takes the first match, so the keyboard never has to be closed to choose.
              const first = stations[0] ?? others[0];
              if (e.key === "Enter" && first) {
                e.preventDefault();
                pick(first);
              }
            }}
            enterKeyHint="search"
            autoComplete="off"
            placeholder={t("home.searchLocation")}
            aria-label={t("home.searchLocation")}
            className="h-12 w-full rounded-card bg-canvas pl-9 pr-3 text-[16px] placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-black/10"
          />
        </div>
        {from && reach ? (
          <p className="mt-3 px-2 text-sm text-muted">{t("home.journeysFrom", { place: from.name })}</p>
        ) : null}
      </div>
      {isLoading ? (
        <div className="py-8 text-center">
          <Spinner />
        </div>
      ) : stations.length + others.length === 0 ? (
        <EmptyState
          icon={<MapPin className="size-5" />}
          title={
            from && reach && reachable === 0
              ? t("home.noJourneys", { place: from.name })
              : t("home.noLocations")
          }
        />
      ) : (
        <div className="space-y-4">
          {stations.length ? (
            <section>
              <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                {t("home.stations")}
              </h3>
              <ul>{stations.map((l) => row(l, <Bus className="size-4" aria-hidden />))}</ul>
            </section>
          ) : null}
          {others.length ? (
            <section>
              <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                {t("home.otherStops")}
              </h3>
              <ul>{others.map((l) => row(l, <MapPin className="size-4" aria-hidden />))}</ul>
            </section>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

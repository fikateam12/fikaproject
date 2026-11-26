"use client";

import { CompanyLogo } from "@/components/company-logo";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatAmount } from "@/shared/money";
import { formatClock, formatDuration } from "@/shared/time";
import type { TripDTO } from "@/shared/types";

/** "06:30 ──● 09:00", matching the FIKA results design. */
export function TimeRow({
  departureAt,
  arrivalAt,
  large = true,
  muted,
}: {
  departureAt: string;
  arrivalAt: string | null;
  large?: boolean;
  muted?: boolean;
}) {
  const size = large ? "text-3xl" : "text-xl";
  return (
    <div className={cn("flex items-center gap-3", muted && "opacity-50")}>
      <span className={cn("font-bold tabular tracking-tight", size)}>{formatClock(departureAt)}</span>
      {arrivalAt ? (
        <>
          <span className="flex items-center" aria-hidden>
            <span className="h-px w-8 bg-faint" />
            <span className="size-2 rounded-full bg-ink" />
          </span>
          <span className={cn("font-bold tabular tracking-tight", size)}>{formatClock(arrivalAt)}</span>
        </>
      ) : null}
    </div>
  );
}

export function viaLabel(trip: TripDTO, t: ReturnType<typeof useT>): string {
  return trip.stops.length
    ? t("common.via", { stops: trip.stops.map((v) => v.name).join(", ") })
    : t("common.direct");
}

/** Bar colour by how full the bus is: green, amber below 6 free, red when full. */
function seatsColour(left: number): string {
  if (left === 0) return "bg-error-ink";
  return left <= 5 ? "bg-amber-500" : "bg-emerald-600";
}

/**
 * A bus on sale: company and plate, price, departure → arrival with the trip's duration, and how
 * many seats are left. A bus without enough free seats for the travellers can't be chosen.
 */
export function TripCard({
  trip,
  travelers = 1,
  onSelect,
}: {
  trip: TripDTO;
  travelers?: number;
  onSelect: (trip: TripDTO) => void;
}) {
  const t = useT();
  const full = trip.seatsAvailable === 0;
  const notEnough = !full && trip.seatsAvailable < travelers;
  const disabled = full || notEnough;
  const booked = Math.max(0, trip.seatsTotal - trip.seatsAvailable);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(trip)}
      className="mb-4 w-full rounded-2xl border border-line bg-paper text-left shadow-sm transition-colors enabled:hover:border-ink disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div className="flex items-start justify-between gap-4 px-5 pt-5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[15px] font-semibold">
            <CompanyLogo name={trip.company.name} url={trip.company.logoUrl} size={24} />
            <span className="truncate">{trip.company.name}</span>
          </p>
          <p className="mt-1 font-mono text-sm text-muted">{trip.plateNumber}</p>
        </div>
        <p className="shrink-0 text-right text-2xl font-bold tabular tracking-tight">
          {formatAmount(trip.priceRwf)} <span className="text-sm font-semibold text-muted">RWF</span>
        </p>
      </div>

      <div className="flex items-center gap-3 px-5 pt-5">
        <div className="min-w-0">
          <p className="text-2xl font-bold tabular tracking-tight">{formatClock(trip.departureAt)}</p>
          <p className="truncate text-sm text-muted">{trip.origin.name}</p>
        </div>
        <div className="flex min-w-0 flex-1 items-center" aria-hidden>
          <span className="size-2 shrink-0 rounded-full bg-ink" />
          <span className="h-px flex-1 border-t-2 border-dashed border-line" />
          {trip.durationMinutes ? (
            <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs font-semibold tabular">
              {formatDuration(trip.durationMinutes)}
            </span>
          ) : null}
          <span className="h-px flex-1 border-t-2 border-dashed border-line" />
          <span className="size-2 shrink-0 rounded-full bg-ink" />
        </div>
        <div className="min-w-0 text-right">
          <p className="text-2xl font-bold tabular tracking-tight">
            {trip.arrivalAt ? formatClock(trip.arrivalAt) : "—"}
          </p>
          <p className="truncate text-sm text-muted">{trip.destination.name}</p>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3 border-t border-line px-5 py-3.5 text-sm">
        <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-subtle" aria-hidden>
          <span
            className={cn("block h-full rounded-full", seatsColour(trip.seatsAvailable))}
            style={{
              width: `${trip.seatsTotal ? Math.max(6, (trip.seatsAvailable / trip.seatsTotal) * 100) : 0}%`,
            }}
          />
        </span>
        <span className="font-semibold tabular">
          {full
            ? t("search.full")
            : notEnough
              ? t("search.notEnoughPlaces", { count: travelers })
              : t("search.placesLeft", { count: trip.seatsAvailable })}
        </span>
        <span className="ml-auto truncate text-muted" title={`${booked}/${trip.seatsTotal}`}>
          {viaLabel(trip, t)}
        </span>
      </div>
    </button>
  );
}

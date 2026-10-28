"use client";

import { CompanyLogo } from "@/components/company-logo";
import { Dot } from "@/components/ui/feedback";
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

function seatsTone(left: number): "success" | "warning" | "error" {
  if (left === 0) return "error";
  return left <= 5 ? "warning" : "success";
}

export function TripCard({
  trip,
  travelers,
  onSelect,
}: {
  trip: TripDTO;
  travelers: number;
  onSelect: (trip: TripDTO) => void;
}) {
  const t = useT();
  const full = trip.seatsAvailable === 0;
  const notEnough = !full && trip.seatsAvailable < travelers;
  const disabled = full || notEnough;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(trip)}
      className="w-full border-b border-line py-6 text-left transition-colors last:border-b-0 enabled:hover:bg-canvas/60 disabled:cursor-not-allowed"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <p className={cn("flex items-center gap-2 text-[15px] font-semibold", disabled && "text-faint")}>
            <CompanyLogo name={trip.company.name} url={trip.company.logoUrl} size={24} />
            {trip.company.name}
            <span className="ml-2 font-mono text-sm font-normal text-muted">{trip.plateNumber}</span>
          </p>
          <TimeRow departureAt={trip.departureAt} arrivalAt={trip.arrivalAt} muted={disabled} />
          <p className={cn("text-[15px]", disabled ? "text-faint" : "text-muted")}>
            {trip.durationMinutes ? `${formatDuration(trip.durationMinutes)} · ` : ""}
            {viaLabel(trip, t)}
          </p>
          <div className="pt-1">
            {full ? (
              <Dot tone="error">{t("search.full")}</Dot>
            ) : notEnough ? (
              <Dot tone="warning">{t("search.notEnoughPlaces", { count: travelers })}</Dot>
            ) : (
              <Dot tone={seatsTone(trip.seatsAvailable)}>
                {t("search.placesLeft", { count: trip.seatsAvailable })}
              </Dot>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn("text-3xl font-bold tabular tracking-tight", disabled && "text-faint")}>
            {formatAmount(trip.priceRwf)}
          </p>
          <p className="text-[15px] text-faint">RWF</p>
        </div>
      </div>
    </button>
  );
}

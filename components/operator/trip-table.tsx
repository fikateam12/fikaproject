"use client";

import type { ReactNode } from "react";
import { StatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/feedback";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatRwf } from "@/shared/money";
import type { CompanyTripDTO } from "@/shared/types";

/** Booked and held seats as a bar (SRS 2.1: monitor real-time seat occupancy). */
export function Occupancy({ seats }: { seats: CompanyTripDTO["seats"] }) {
  const { t } = useI18n();
  const pct = (n: number) => (seats.total ? (n / seats.total) * 100 : 0);
  return (
    <div className="min-w-36">
      <div className="flex h-2 overflow-hidden rounded-full bg-subtle" aria-hidden>
        <div className="bg-ink" style={{ width: `${pct(seats.booked)}%` }} />
        <div className="bg-warning" style={{ width: `${pct(seats.held)}%` }} />
      </div>
      <p className="mt-1 text-sm tabular">
        {t("ops.trips.booked", { booked: seats.booked, total: seats.total })}
        {seats.held ? (
          <span className="text-warning-ink"> · {t("ops.trips.held", { count: seats.held })}</span>
        ) : null}
      </p>
    </div>
  );
}

export function TripTable({
  trips,
  actions,
}: {
  trips: CompanyTripDTO[];
  actions?: (trip: CompanyTripDTO) => ReactNode;
}) {
  const { t, locale } = useI18n();
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t("ops.trips.columns.departure")}</Th>
          <Th>{t("ops.trips.columns.route")}</Th>
          <Th>{t("ops.trips.columns.bus")}</Th>
          <Th>{t("ops.trips.columns.seats")}</Th>
          <Th className="text-right">{t("ops.trips.columns.fare")}</Th>
          <Th>{t("ops.trips.columns.status")}</Th>
          {actions ? (
            <Th>
              <span className="sr-only">{t("common.actions")}</span>
            </Th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {trips.map((trip) => (
          <Tr key={trip.id} className={cn(trip.status === "cancelled" && "opacity-60")}>
            <Td className="whitespace-nowrap font-medium tabular">
              {formatDateTime(trip.departureAt, locale)}
              {trip.timetableId ? null : (
                <Badge tone="info" className="ml-2">
                  {t("ops.trips.express")}
                </Badge>
              )}
            </Td>
            <Td>
              {trip.route.origin.name} → {trip.route.destination.name}
            </Td>
            <Td>
              <p className="font-mono text-sm">{trip.bus.plateNumber}</p>
              <p className="text-sm text-muted">{trip.driver.name}</p>
            </Td>
            <Td>
              <Occupancy seats={trip.seats} />
            </Td>
            <Td className="text-right tabular">{formatRwf(trip.priceRwf)}</Td>
            <Td>
              <StatusBadge kind="trip" status={trip.status} />
            </Td>
            {actions ? <Td className="text-right">{actions(trip)}</Td> : null}
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

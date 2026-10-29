"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useState } from "react";
import { StatusBadge } from "@/components/status";
import { PageHeader, StatCard } from "@/components/ui/card";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { addDays, formatClock, kigaliDate } from "@/shared/time";
import type { DriverTripLogDTO } from "@/shared/types";

// A driver's trip log (SRS 2.1 "track driver trip logs"): the trips driven, with their bus,
// passengers and hours, and the trips to come.

export default function DriverTripLogPage() {
  const { t, locale } = useI18n();
  const { id } = useParams<{ id: string }>() ?? { id: "" };
  const today = kigaliDate();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(addDays(today, 14));
  const log = useQuery({
    queryKey: ["operator", "driver-log", id, from, to],
    queryFn: () => apiFetch<DriverTripLogDTO>(`/operator/drivers/${id}/trips`, { query: { from, to } }),
    enabled: !!from && !!to && from <= to,
  });

  if (log.isLoading) return <PageLoader />;
  if (!log.data) return <Alert tone="error" title={errorMessage(log.error, t)} />;
  const { driver, summary, trips } = log.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.driverLog.title", { name: driver.name })}
        subtitle={t("ops.driverLog.subtitle", { license: driver.licenseNumber })}
        actions={
          <>
            <Field label={t("ops.reports.from")}>
              {(p) => (
                <Input {...p} type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} />
              )}
            </Field>
            <Field label={t("ops.reports.to")}>
              {(p) => (
                <Input {...p} type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
              )}
            </Field>
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label={t("ops.driverLog.driven")} value={summary.driven} highlight />
        <StatCard label={t("ops.driverLog.hours")} value={summary.hoursDriven} />
        <StatCard label={t("ops.driverLog.passengers")} value={summary.passengersBoarded} />
        <StatCard label={t("ops.driverLog.upcoming")} value={summary.upcoming} />
        <StatCard label={t("ops.driverLog.cancelled")} value={summary.cancelled} />
      </div>
      {trips.length ? (
        <TableCard>
          <Table>
            <thead>
              <tr>
                <Th>{t("ops.driverLog.departure")}</Th>
                <Th>{t("ops.driverLog.route")}</Th>
                <Th>{t("ops.driverLog.bus")}</Th>
                <Th className="text-right">{t("ops.driverLog.seats")}</Th>
                <Th className="text-right">{t("ops.driverLog.boarded")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {trips.map((trip) => (
                <Tr key={trip.id}>
                  <Td className="whitespace-nowrap">
                    {formatDate(trip.departureAt, locale, { weekday: "short" })}{" "}
                    <span className="font-semibold tabular">{formatClock(trip.departureAt)}</span>
                    {trip.arrivalAt ? (
                      <span className="text-muted tabular"> → {formatClock(trip.arrivalAt)}</span>
                    ) : null}
                  </Td>
                  <Td>
                    {trip.origin} → {trip.destination}
                  </Td>
                  <Td className="font-mono text-sm">{trip.plateNumber}</Td>
                  <Td className="text-right tabular">
                    {trip.seatsBooked}/{trip.seatsTotal}
                  </Td>
                  <Td className="text-right tabular">{trip.boarded}</Td>
                  <Td>
                    <StatusBadge kind="trip" status={trip.status} />
                    {trip.cancelReason ? (
                      <p className="mt-1 text-xs text-muted">{trip.cancelReason}</p>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableCard>
      ) : (
        <EmptyState title={t("ops.driverLog.empty")} />
      )}
    </div>
  );
}

"use client";

import { Armchair, Bus, CalendarClock, UserRound } from "lucide-react";
import Link from "next/link";
import { TripTable } from "@/components/operator/trip-table";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, StatCard } from "@/components/ui/card";
import { EmptyState, PageLoader } from "@/components/ui/feedback";
import { TableCard } from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { useBuses, useCompanyTrips, useDrivers } from "@/lib/operator";

export default function OperatorOverviewPage() {
  const t = useT();
  const { user } = useAuth();
  const fleet = !!user?.scopes.includes("fleet.manage");
  const timetables = !!user?.scopes.includes("timetables.manage");
  const trips = useCompanyTrips({ days: 1 });
  const buses = useBuses();
  const drivers = useDrivers();
  const today = (trips.data ?? []).filter((trip) => trip.status !== "cancelled");
  const booked = today.reduce((sum, trip) => sum + trip.seats.booked, 0);
  const seats = today.reduce((sum, trip) => sum + trip.seats.total, 0);

  return (
    <div className="space-y-6">
      <PageHeader title={t("ops.overview.title")} subtitle={t("ops.overview.subtitle")} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          highlight
          label={t("ops.overview.tripsToday")}
          value={trips.data ? today.length : "—"}
          icon={<CalendarClock className="size-5" />}
        />
        <StatCard
          label={t("ops.overview.seatsBooked")}
          value={trips.data ? `${booked}/${seats}` : "—"}
          icon={<Armchair className="size-5" />}
        />
        <Link href={fleet ? "/operator/fleet" : "/operator"} className="block">
          <StatCard
            label={t("ops.overview.buses")}
            value={buses.data?.filter((b) => b.status === "active").length ?? "—"}
            icon={<Bus className="size-5" />}
          />
        </Link>
        <Link href={fleet ? "/operator/fleet" : "/operator"} className="block">
          <StatCard
            label={t("ops.overview.drivers")}
            value={drivers.data?.filter((d) => d.status === "available").length ?? "—"}
            icon={<UserRound className="size-5" />}
          />
        </Link>
      </div>
      <TableCard>
        {trips.isLoading ? (
          <PageLoader />
        ) : !trips.data?.length ? (
          <EmptyState
            icon={<CalendarClock className="size-5" />}
            title={t("ops.overview.noTrips")}
            body={t("ops.overview.gettingStarted")}
            action={
              timetables ? (
                <ButtonLink href="/operator/timetables" variant="outline">
                  {t("ops.nav.timetables")}
                </ButtonLink>
              ) : undefined
            }
          />
        ) : (
          <TripTable trips={trips.data} />
        )}
      </TableCard>
    </div>
  );
}

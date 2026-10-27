"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pager } from "@/components/portal/pager";
import { StatusBadge } from "@/components/status";
import { Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import { formatClock } from "@/shared/time";
import type { AgentPassengerDTO, BookingDTO, Paginated } from "@/shared/types";

// The passengers an agent registered, with whether each has booked yet (the conversion the agent's
// incentives count), and the agent's recent assisted bookings.

const PAGE_SIZE = 20;

export default function AgentPassengersPage() {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(1);
  const passengers = useQuery({
    queryKey: ["agent", "passengers", page],
    queryFn: () =>
      apiFetch<Paginated<AgentPassengerDTO>>("/agent/passengers", { query: { page, pageSize: PAGE_SIZE } }),
    placeholderData: (previous) => previous,
  });
  const bookings = useQuery({
    queryKey: ["agent", "bookings"],
    queryFn: () => apiFetch<BookingDTO[]>("/bookings"),
  });
  if (passengers.isLoading) return <PageLoader />;

  return (
    <div className="space-y-6 pt-3">
      <section>
        <h1 className="mb-3 text-xl font-bold">{t("agentPortal.passengers.title")}</h1>
        {passengers.data?.items.length ? (
          <>
            <ul className="divide-y divide-line rounded-2xl bg-canvas">
              {passengers.data.items.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name ?? "—"}</p>
                    <p className="text-sm text-muted tabular">
                      {p.phone} ·{" "}
                      {t("agentPortal.passengers.registered", { date: formatDate(p.registeredAt, locale) })}
                    </p>
                  </div>
                  {p.bookings ? (
                    <Badge tone="success">{t("agentPortal.passengers.trips", { count: p.bookings })}</Badge>
                  ) : (
                    <Badge>{t("agentPortal.passengers.notYet")}</Badge>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE_SIZE} total={passengers.data.total} onPage={setPage} />
          </>
        ) : (
          <EmptyState title={t("agentPortal.passengers.empty")} />
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">{t("agentPortal.passengers.bookings")}</h2>
        {bookings.data?.length ? (
          <ul className="divide-y divide-line rounded-2xl bg-canvas">
            {bookings.data.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {b.trip.origin.name} → {b.trip.destination.name}
                  </p>
                  <p className="text-sm text-muted tabular">
                    {formatDate(b.trip.departureAt, locale)} {formatClock(b.trip.departureAt)} ·{" "}
                    {formatRwf(b.totalRwf)}
                  </p>
                </div>
                <StatusBadge kind="booking" status={b.status} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t("agentPortal.passengers.noBookings")} />
        )}
      </section>
    </div>
  );
}

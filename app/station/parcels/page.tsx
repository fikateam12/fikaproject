"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackagePlus, PackageSearch, ScanLine } from "lucide-react";
import { ParcelSyncBadge } from "@/components/parcels/desk-sync";
import { ParcelList } from "@/components/parcels/parcel-list";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { ParcelDeskSummaryDTO, ParcelDTO } from "@/shared/types";

// Station agent parcel dashboard (SRS 6.3.3 A): today's counters, the agent's shift balance (cash
// vs Mobile Money), big buttons for the three desk jobs, the connection badge, and the parcels to
// put on a bus or to receive, with the unclaimed ones flagged.

export default function ParcelDeskPage() {
  const t = useT();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const summary = useQuery({
    queryKey: ["parcels", "summary"],
    queryFn: () => apiFetch<ParcelDeskSummaryDTO>("/desk/parcels/summary"),
    refetchInterval: 30_000,
  });
  const move = useMutation({
    mutationFn: (input: { id: string; step: "dispatch" | "arrive" }) =>
      apiFetch<ParcelDTO>(`/parcels/${input.id}/${input.step}`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["parcels"] }),
    onError: (err) => toastError(err, t),
  });
  const data = summary.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("parcels.title")}
        subtitle={t("parcels.subtitle", { station: user?.station?.name ?? "" })}
        actions={<ParcelSyncBadge />}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <ButtonLink href="/station/parcels/new" size="xl" className="h-20 rounded-card">
          <PackagePlus aria-hidden />
          {t("parcels.actions.log")}
        </ButtonLink>
        <ButtonLink href="/station/parcels/pickup" size="xl" variant="outline" className="h-20 rounded-card">
          <ScanLine aria-hidden />
          {t("parcels.actions.pickup")}
        </ButtonLink>
        <ButtonLink href="/station/parcels/search" size="xl" variant="outline" className="h-20 rounded-card">
          <PackageSearch aria-hidden />
          {t("parcels.actions.search")}
        </ButtonLink>
      </div>

      {summary.isLoading ? <PageLoader /> : null}
      {summary.isError ? <Alert tone="warning" title={errorMessage(summary.error, t)} /> : null}
      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatCard label={t("parcels.counters.logged")} value={data.today.logged} />
            <StatCard label={t("parcels.counters.pending")} value={data.pendingPickup} />
            <StatCard label={t("parcels.counters.handedOver")} value={data.today.handedOver} />
            <StatCard
              highlight
              label={`${t("parcels.shift.title")} · ${t("parcels.shift.cash")}`}
              value={formatRwf(data.shift.cashRwf)}
              hint={t("parcels.shift.count", { count: data.shift.parcels })}
            />
            <StatCard
              label={`${t("parcels.shift.title")} · ${t("parcels.shift.momo")}`}
              value={formatRwf(data.shift.momoRwf)}
            />
          </div>
          {data.deskClosed ? <Alert tone="warning" title={t("parcels.form.deskClosed")} /> : null}
          {data.unclaimed.length ? (
            <Card className="border-amber-300">
              <CardHeader title={t("parcels.unclaimed")} subtitle={t("parcels.unclaimedBody")} />
              <ParcelList parcels={data.unclaimed} empty="" />
            </Card>
          ) : null}
          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title={t("parcels.incoming")} />
              <ParcelList
                parcels={data.incoming}
                empty={t("parcels.noIncoming")}
                action={(p) =>
                  p.status === "logged" || p.status === "in_transit" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => move.mutate({ id: p.id, step: "arrive" })}
                    >
                      {t("parcels.markArrived")}
                    </Button>
                  ) : null
                }
              />
            </Card>
            <Card>
              <CardHeader title={t("parcels.outgoing")} />
              <ParcelList
                parcels={data.outgoing}
                empty={t("parcels.noOutgoing")}
                action={(p) => (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => move.mutate({ id: p.id, step: "dispatch" })}
                  >
                    {t("parcels.markDispatched")}
                  </Button>
                )}
              />
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

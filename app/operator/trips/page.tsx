"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { TripTable } from "@/components/operator/trip-table";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { TableCard } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { OPS, useBuses, useCompanyRoutes, useCompanyTrips, useDrivers } from "@/lib/operator";
import { formatRwf } from "@/shared/money";
import { addDays, kigaliDate, kigaliDateTime } from "@/shared/time";
import type { CompanyTripDTO } from "@/shared/types";

const DAYS_SHOWN = 7;

function ExpressTripDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const branch = user?.role === "branch_manager" ? (user.station?.id ?? null) : null;
  const routes = useCompanyRoutes();
  const buses = useBuses();
  const drivers = useDrivers();
  const empty = {
    routeId: "",
    date: addDays(kigaliDate(), 1),
    time: "08:00",
    busId: "",
    driverId: "",
    fare: "",
  };
  const [form, setForm] = useState(empty);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the dialog opens
  useEffect(() => {
    if (open) setForm(empty);
  }, [open]);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<CompanyTripDTO>("/operator/trips", {
        method: "POST",
        body: {
          routeId: form.routeId,
          departureAt: kigaliDateTime(form.date, form.time).toISOString(),
          busId: form.busId,
          driverId: form.driverId,
          priceRwf: form.fare ? Number(form.fare) : null,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.trips.added"));
      onOpenChange(false);
    },
  });
  const valid = !!form.routeId && !!form.date && !!form.time && !!form.busId && !!form.driverId;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("ops.trips.addExpress")}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.add")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("ops.timetables.route")} className="sm:col-span-2">
          {(p) => (
            <Select
              {...p}
              value={form.routeId}
              onChange={(e) => setForm({ ...form, routeId: e.target.value })}
            >
              <option value="">{t("common.selectPlaceholder")}</option>
              {(routes.data ?? [])
                .filter((r) => r.active && (!branch || r.origin.id === branch))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.origin.name} → {r.destination.name} · {formatRwf(r.priceRwf)}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label={t("common.date")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              min={kigaliDate()}
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("common.time")}>
          {(p) => (
            <Input
              {...p}
              type="time"
              value={form.time}
              onChange={(e) => setForm({ ...form, time: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("ops.timetables.bus")}>
          {(p) => (
            <Select {...p} value={form.busId} onChange={(e) => setForm({ ...form, busId: e.target.value })}>
              <option value="">{t("common.selectPlaceholder")}</option>
              {(buses.data ?? [])
                .filter((b) => b.status === "active")
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.plateNumber} · {b.totalSeats}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label={t("ops.timetables.driver")}>
          {(p) => (
            <Select
              {...p}
              value={form.driverId}
              onChange={(e) => setForm({ ...form, driverId: e.target.value })}
            >
              <option value="">{t("common.selectPlaceholder")}</option>
              {(drivers.data ?? [])
                .filter((d) => d.status === "available")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        {branch ? null : (
          <Field
            label={t("ops.trips.fare")}
            optional={t("common.optional")}
            hint={t("ops.trips.fareHint")}
            className="sm:col-span-2"
          >
            {(p) => (
              <Input
                placeholder={t("placeholders.amountRwf")}
                {...p}
                inputMode="numeric"
                value={form.fare}
                onChange={(e) => setForm({ ...form, fare: e.target.value.replace(/\D/g, "") })}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

export default function OperatorTripsPage() {
  const t = useT();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(kigaliDate());
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<CompanyTripDTO | null>(null);
  const [reason, setReason] = useState("");
  const trips = useCompanyTrips({ date: from, days: DAYS_SHOWN });
  const cancel = useMutation({
    mutationFn: (trip: CompanyTripDTO) =>
      apiFetch(`/operator/trips/${trip.id}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.trips.cancelled"));
      setCancelling(null);
    },
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.trips.title")}
        subtitle={t("ops.trips.subtitle")}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("ops.trips.addExpress")}
          </Button>
        }
      />
      <div className="flex items-end gap-3">
        <Field label={t("ops.trips.from")} className="w-48">
          {(p) => (
            <Input
              {...p}
              type="date"
              value={from}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
            />
          )}
        </Field>
      </div>
      <TableCard>
        {trips.isLoading ? (
          <PageLoader />
        ) : !trips.data?.length ? (
          <EmptyState icon={<Ticket className="size-5" />} title={t("ops.trips.empty")} />
        ) : (
          <TripTable
            trips={trips.data}
            actions={(trip) =>
              trip.status === "scheduled" && trip.seats.booked + trip.seats.held === 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-error-ink"
                  onClick={() => {
                    setReason("");
                    setCancelling(trip);
                  }}
                >
                  {t("ops.trips.cancel")}
                </Button>
              ) : null
            }
          />
        )}
      </TableCard>
      <ExpressTripDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={t("ops.trips.cancelTitle")}
        body={t("ops.trips.cancelBody")}
        confirmLabel={t("ops.trips.cancel")}
        danger
        loading={cancel.isPending}
        onConfirm={() => cancelling && reason.trim().length >= 3 && cancel.mutate(cancelling)}
      >
        <Field label={t("ops.trips.reason")}>
          {(p) => (
            <Textarea
              placeholder={t("placeholders.reason")}
              {...p}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          )}
        </Field>
      </ConfirmDialog>
    </div>
  );
}

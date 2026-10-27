"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime, weekdayShort } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { OPS, useBuses, useCompanyRoutes, useDrivers, useTimetables } from "@/lib/operator";
import { cn } from "@/lib/utils";
import { formatRwf } from "@/shared/money";
import type { TimetableDTO } from "@/shared/types";

/** ISO weekdays, Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 7];

function DaysLabel({ days }: { days: number[] }) {
  const { t, locale } = useI18n();
  if (days.length === 7) return <>{t("ops.timetables.everyDay")}</>;
  return <>{days.map((d) => weekdayShort(d % 7, locale)).join(", ")}</>;
}

function TimetableDialog({
  timetable,
  open,
  onOpenChange,
}: {
  /** null adds a new timetable; its route can't change afterwards. */
  timetable: TimetableDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const routes = useCompanyRoutes();
  const buses = useBuses();
  const drivers = useDrivers();
  const [form, setForm] = useState({ routeId: "", time: "08:00", days: WEEK, busId: "", driverId: "" });
  useEffect(() => {
    if (!open) return;
    setForm({
      routeId: timetable?.route.id ?? "",
      time: timetable?.departureTime ?? "08:00",
      days: timetable?.daysOfWeek ?? WEEK,
      busId: timetable?.bus.id ?? "",
      driverId: timetable?.driver.id ?? "",
    });
  }, [open, timetable]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        departureTime: form.time,
        daysOfWeek: form.days,
        busId: form.busId,
        driverId: form.driverId,
      };
      return timetable
        ? apiFetch<TimetableDTO>(`/operator/timetables/${timetable.id}`, { method: "PATCH", body })
        : apiFetch<TimetableDTO>("/operator/timetables", {
            method: "POST",
            body: { ...body, routeId: form.routeId },
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.timetables.saved"));
      onOpenChange(false);
    },
  });
  const busy =
    save.error instanceof ApiError && (save.error.code === "BUS_BUSY" || save.error.code === "DRIVER_BUSY")
      ? (save.error.details as { departureAt?: string } | undefined)?.departureAt
      : undefined;
  const valid =
    !!form.routeId &&
    /^\d{2}:\d{2}$/.test(form.time) &&
    form.days.length > 0 &&
    !!form.busId &&
    !!form.driverId;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={timetable ? t("ops.timetables.edit") : t("ops.timetables.add")}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)}>
            {busy ? formatDateTime(busy, locale) : null}
          </Alert>
        ) : null}
        <Field label={t("ops.timetables.route")} className="sm:col-span-2">
          {(p) => (
            <Select
              {...p}
              value={form.routeId}
              disabled={!!timetable}
              onChange={(e) => setForm({ ...form, routeId: e.target.value })}
            >
              <option value="">{t("common.selectPlaceholder")}</option>
              {(routes.data ?? [])
                .filter((r) => r.active || r.id === form.routeId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.origin.name} → {r.destination.name} · {formatRwf(r.priceRwf)}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label={t("ops.timetables.departureTime")}>
          {(p) => (
            <Input
              {...p}
              type="time"
              value={form.time}
              onChange={(e) => setForm({ ...form, time: e.target.value })}
            />
          )}
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t("ops.timetables.days")}</p>
          <div className="flex flex-wrap gap-1">
            {WEEK.map((d) => {
              const on = form.days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setForm({
                      ...form,
                      days: on ? form.days.filter((x) => x !== d) : [...form.days, d].sort(),
                    })
                  }
                  className={cn(
                    "h-9 min-w-11 rounded-input border px-2 text-sm font-medium",
                    on ? "border-ink bg-ink text-white" : "border-line bg-paper hover:bg-subtle",
                  )}
                >
                  {weekdayShort(d % 7, locale)}
                </button>
              );
            })}
          </div>
        </div>
        <Field label={t("ops.timetables.bus")}>
          {(p) => (
            <Select {...p} value={form.busId} onChange={(e) => setForm({ ...form, busId: e.target.value })}>
              <option value="">{t("common.selectPlaceholder")}</option>
              {(buses.data ?? [])
                .filter((b) => b.status === "active" || b.id === form.busId)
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
                .filter((d) => d.status === "available" || d.id === form.driverId)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}

export default function OperatorTimetablesPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data, isLoading } = useTimetables();
  const routes = useCompanyRoutes();
  const buses = useBuses();
  const drivers = useDrivers();
  const [editing, setEditing] = useState<TimetableDTO | null | "new">(null);
  const toggle = useMutation({
    mutationFn: (timetable: TimetableDTO) =>
      apiFetch(`/operator/timetables/${timetable.id}`, {
        method: "PATCH",
        body: { active: !timetable.active },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: OPS }),
    onError: (err) => toastError(err, t),
  });
  const ready = !!routes.data?.length && !!buses.data?.length && !!drivers.data?.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.timetables.title")}
        subtitle={t("ops.timetables.subtitle")}
        actions={
          <Button disabled={!ready} onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("ops.timetables.add")}
          </Button>
        }
      />
      {!ready && !routes.isLoading && !buses.isLoading && !drivers.isLoading ? (
        <Alert tone="info" title={t("ops.timetables.needsSetup")} />
      ) : null}
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.length ? (
          <EmptyState icon={<CalendarClock className="size-5" />} title={t("ops.timetables.empty")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("ops.timetables.columns.route")}</Th>
                <Th>{t("ops.timetables.columns.time")}</Th>
                <Th>{t("ops.timetables.columns.days")}</Th>
                <Th>{t("ops.timetables.columns.bus")}</Th>
                <Th>{t("ops.timetables.columns.driver")}</Th>
                <Th>{t("ops.timetables.columns.status")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {data.map((tt) => (
                <Tr key={tt.id}>
                  <Td className="font-medium">
                    {tt.route.origin.name} → {tt.route.destination.name}
                  </Td>
                  <Td className="font-semibold tabular">{tt.departureTime}</Td>
                  <Td className="text-sm">
                    <DaysLabel days={tt.daysOfWeek} />
                  </Td>
                  <Td className="font-mono text-sm">{tt.bus.plateNumber}</Td>
                  <Td className="text-sm">{tt.driver.name}</Td>
                  <Td>
                    <StatusBadge kind="timetable" status={tt.active ? "active" : "inactive"} />
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("ops.timetables.edit")}
                      onClick={() => setEditing(tt)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate(tt)}
                    >
                      {tt.active ? t("ops.timetables.stop") : t("ops.timetables.resume")}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </TableCard>
      <TimetableDialog
        timetable={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </div>
  );
}

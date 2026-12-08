"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Route as RouteIcon, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LocationSelect } from "@/components/portal/location-select";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { AmountInput, Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { OPS, useCompanyRoutes } from "@/lib/operator";
import { formatRwf } from "@/shared/money";
import { formatDuration } from "@/shared/time";
import type { CompanyRouteDTO } from "@/shared/types";

interface StopRow {
  key: number;
  locationId: string;
  minutes: string;
}

let stopKeys = 0;
const newStop = (locationId = "", minutes = ""): StopRow => ({ key: ++stopKeys, locationId, minutes });

/** "Price exceeds the legal RURA cap" with the cap, when the API says so. */
function fareError(err: unknown, t: ReturnType<typeof useT>): string | null {
  if (!err) return null;
  if (err instanceof ApiError && err.code === "FARE_ABOVE_CAP") {
    const cap = (err.details as { capRwf?: number } | undefined)?.capRwf;
    return cap
      ? `${errorMessage(err, t)} ${t("ops.routes.capIs", { cap: formatRwf(cap) })}`
      : errorMessage(err, t);
  }
  return errorMessage(err, t);
}

function RouteDialog({
  route,
  open,
  onOpenChange,
}: {
  /** null adds a new route; its two ends can't change afterwards. */
  route: CompanyRouteDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ origin: "", destination: "", fare: "", duration: "", distance: "" });
  const [stops, setStops] = useState<StopRow[]>([]);
  useEffect(() => {
    if (!open) return;
    setForm({
      origin: route?.origin.id ?? "",
      destination: route?.destination.id ?? "",
      fare: route ? String(route.priceRwf) : "",
      duration: route?.durationMinutes ? String(route.durationMinutes) : "",
      distance: route?.distanceKm ? String(route.distanceKm) : "",
    });
    setStops(
      route?.stops.map((s) =>
        newStop(s.location.id, s.minutesFromOrigin ? String(s.minutesFromOrigin) : ""),
      ) ?? [],
    );
  }, [open, route]);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        stops: stops
          .filter((s) => s.locationId)
          .map((s) => ({
            locationId: s.locationId,
            minutesFromOrigin: s.minutes ? Number(s.minutes) : null,
          })),
        priceRwf: Number(form.fare),
        durationMinutes: form.duration ? Number(form.duration) : null,
        distanceKm: form.distance ? Number(form.distance) : null,
      };
      return route
        ? apiFetch<CompanyRouteDTO>(`/operator/routes/${route.id}`, { method: "PATCH", body })
        : apiFetch<CompanyRouteDTO>("/operator/routes", {
            method: "POST",
            body: { ...body, originId: form.origin, destinationId: form.destination },
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.routes.saved"));
      onOpenChange(false);
    },
  });

  const used = [form.origin, form.destination, ...stops.map((s) => s.locationId)];
  const valid =
    !!form.origin &&
    !!form.destination &&
    Number(form.fare) > 0 &&
    (!form.duration || Number(form.duration) >= 10) &&
    stops.every((s) => !s.minutes || Number(s.minutes) > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={route ? t("ops.routes.edit") : t("ops.routes.add")}
      description={route ? `${route.origin.name} → ${route.destination.name}` : undefined}
      size="lg"
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={fareError(save.error, t)} />
        ) : null}
        {route ? null : (
          <>
            <Field label={t("ops.routes.origin")}>
              {(p) => (
                <LocationSelect
                  {...p}
                  value={form.origin}
                  onChange={(origin) => setForm({ ...form, origin })}
                />
              )}
            </Field>
            <Field label={t("ops.routes.destination")}>
              {(p) => (
                <LocationSelect
                  {...p}
                  value={form.destination}
                  exclude={[form.origin]}
                  onChange={(destination) => setForm({ ...form, destination })}
                />
              )}
            </Field>
          </>
        )}
        <div className="space-y-2 sm:col-span-2">
          <p className="text-sm font-medium">{t("ops.routes.stops")}</p>
          {stops.map((stop, i) => (
            <div key={stop.key} className="flex items-center gap-2">
              <span className="w-6 text-sm text-muted tabular">{i + 1}.</span>
              <div className="min-w-0 flex-1">
                <LocationSelect
                  value={stop.locationId}
                  exclude={used.filter((id) => id && id !== stop.locationId)}
                  onChange={(locationId) =>
                    setStops(stops.map((s) => (s.key === stop.key ? { ...s, locationId } : s)))
                  }
                />
              </div>
              <Input
                className="w-28"
                inputMode="numeric"
                placeholder="min"
                aria-label={t("ops.routes.minutesFromOrigin")}
                value={stop.minutes}
                onChange={(e) =>
                  setStops(
                    stops.map((s) =>
                      s.key === stop.key ? { ...s, minutes: e.target.value.replace(/\D/g, "") } : s,
                    ),
                  )
                }
              />
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={t("ops.routes.removeStop")}
                onClick={() => setStops(stops.filter((s) => s.key !== stop.key))}
              >
                <X aria-hidden />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setStops([...stops, newStop()])}>
            <Plus aria-hidden />
            {t("ops.routes.addStop")}
          </Button>
        </div>
        <Field label={t("ops.routes.fare")}>
          {(p) => (
            <AmountInput
              placeholder={t("placeholders.amountRwf")}
              {...p}
              maxDigits={9}
              value={form.fare}
              onValueChange={(fare) => setForm({ ...form, fare })}
            />
          )}
        </Field>
        <Field label={t("ops.routes.duration")} optional={t("common.optional")}>
          {(p) => (
            <AmountInput
              placeholder={t("placeholders.durationMin")}
              {...p}
              maxDigits={4}
              value={form.duration}
              onValueChange={(duration) => setForm({ ...form, duration })}
            />
          )}
        </Field>
        <Field label={t("ops.routes.distance")} optional={t("common.optional")}>
          {(p) => (
            <AmountInput
              placeholder={t("placeholders.distanceKm")}
              {...p}
              decimal
              value={form.distance}
              onValueChange={(distance) => setForm({ ...form, distance })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

export default function OperatorRoutesPage() {
  const t = useT();
  const queryClient = useQueryClient();
  const { data, isLoading } = useCompanyRoutes();
  const [editing, setEditing] = useState<CompanyRouteDTO | null | "new">(null);
  const toggle = useMutation({
    mutationFn: (route: CompanyRouteDTO) =>
      apiFetch(`/operator/routes/${route.id}`, { method: "PATCH", body: { active: !route.active } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: OPS }),
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.routes.title")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("ops.routes.add")}
          </Button>
        }
      />
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.length ? (
          <EmptyState icon={<RouteIcon className="size-5" />} title={t("ops.routes.empty")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("ops.routes.columns.route")}</Th>
                <Th>{t("ops.routes.columns.stops")}</Th>
                <Th className="text-right">{t("ops.routes.columns.fare")}</Th>
                <Th className="text-right">{t("ops.routes.columns.cap")}</Th>
                <Th>{t("ops.routes.columns.duration")}</Th>
                <Th>{t("ops.routes.columns.timetables")}</Th>
                <Th>{t("ops.routes.columns.status")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => {
                const above = r.capRwf !== null && r.priceRwf > r.capRwf;
                return (
                  <Tr key={r.id}>
                    <Td className="font-medium">
                      {r.origin.name} → {r.destination.name}
                    </Td>
                    <Td className="text-sm text-muted">
                      {r.stops.map((s) => s.location.name).join(", ") || "—"}
                    </Td>
                    <Td className="text-right font-semibold tabular">
                      {formatRwf(r.priceRwf)}
                      {above ? (
                        <Badge tone="error" className="ml-2">
                          {t("ops.routes.aboveCap")}
                        </Badge>
                      ) : null}
                    </Td>
                    <Td className="text-right text-sm tabular text-muted">
                      {r.capRwf === null ? t("ops.routes.noCap") : formatRwf(r.capRwf)}
                    </Td>
                    <Td className="whitespace-nowrap text-sm">
                      {r.durationMinutes ? formatDuration(r.durationMinutes) : "—"}
                    </Td>
                    <Td className="text-sm">{r.timetables}</Td>
                    <Td>
                      <StatusBadge kind="companyRoute" status={r.active ? "active" : "inactive"} />
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        aria-label={t("ops.routes.edit")}
                        onClick={() => setEditing(r)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate(r)}
                      >
                        {r.active ? t("ops.routes.stopSelling") : t("ops.routes.sellAgain")}
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </TableCard>
      <RouteDialog
        route={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </div>
  );
}

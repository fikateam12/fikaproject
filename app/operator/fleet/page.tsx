"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bus, Pencil, Plus, ScrollText, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { OPS, useBuses, useDrivers } from "@/lib/operator";
import { formatPhone } from "@/shared/money";
import type { BusDTO, DriverDTO } from "@/shared/types";

function BusDialog({
  bus,
  open,
  onOpenChange,
}: {
  bus: BusDTO | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ plate: "", model: "", seats: "", status: "active" });
  useEffect(() => {
    if (!open) return;
    setForm({
      plate: bus?.plateNumber ?? "",
      model: bus?.model ?? "",
      seats: bus ? String(bus.totalSeats) : "",
      status: bus?.status ?? "active",
    });
  }, [open, bus]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        plateNumber: form.plate,
        model: form.model.trim() || null,
        totalSeats: Number(form.seats),
      };
      return bus
        ? apiFetch<BusDTO>(`/operator/buses/${bus.id}`, {
            method: "PATCH",
            body: { ...body, status: form.status },
          })
        : apiFetch<BusDTO>("/operator/buses", { method: "POST", body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.fleet.busSaved"));
      onOpenChange(false);
    },
  });
  const seats = Number(form.seats);
  const valid = form.plate.trim().length >= 4 && Number.isInteger(seats) && seats >= 1 && seats <= 99;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={bus ? t("ops.fleet.editBus") : t("ops.fleet.addBus")}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("ops.fleet.plate")}>
          {(p) => (
            <Input
              {...p}
              value={form.plate}
              placeholder="RAD 123 A"
              onChange={(e) => setForm({ ...form, plate: e.target.value.toUpperCase() })}
              autoFocus
            />
          )}
        </Field>
        <Field label={t("ops.fleet.model")} optional={t("common.optional")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.busModel")}
              {...p}
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t("ops.fleet.seats")}
          hint={
            bus && bus.upcomingTrips > 0
              ? t("ops.fleet.seatsLocked")
              : seats > 0
                ? t("ops.fleet.seatsHint", { count: String(seats).padStart(2, "0") })
                : undefined
          }
        >
          {(p) => (
            <Input
              placeholder={t("placeholders.seats")}
              {...p}
              inputMode="numeric"
              value={form.seats}
              onChange={(e) => setForm({ ...form, seats: e.target.value.replace(/\D/g, "") })}
            />
          )}
        </Field>
        {bus ? (
          <Field label={t("ops.fleet.status")}>
            {(p) => (
              <Select
                {...p}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
              >
                {(["active", "maintenance", "retired"] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`statuses.bus.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function DriverDialog({
  driver,
  open,
  onOpenChange,
}: {
  driver: DriverDTO | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: "", phone: "", license: "", status: "available" });
  useEffect(() => {
    if (!open) return;
    setForm({
      name: driver?.name ?? "",
      phone: driver?.phone.replace("+250", "") ?? "",
      license: driver?.licenseNumber ?? "",
      status: driver?.status ?? "available",
    });
  }, [open, driver]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, phone: form.phone, licenseNumber: form.license };
      return driver
        ? apiFetch<DriverDTO>(`/operator/drivers/${driver.id}`, {
            method: "PATCH",
            body: { ...body, status: form.status },
          })
        : apiFetch<DriverDTO>("/operator/drivers", { method: "POST", body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPS });
      toast.success(t("ops.fleet.driverSaved"));
      onOpenChange(false);
    },
  });
  const valid =
    form.name.trim().length >= 2 &&
    form.phone.replace(/\D/g, "").length >= 9 &&
    form.license.trim().length >= 3;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={driver ? t("ops.fleet.editDriver") : t("ops.fleet.addDriver")}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("ops.fleet.driverName")} className="sm:col-span-2">
          {(p) => (
            <Input
              placeholder={t("auth.namePlaceholder")}
              {...p}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
          )}
        </Field>
        <Field label={t("common.phone")}>
          {(p) => (
            <PhoneInput
              {...p}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d\s]/g, "") })}
            />
          )}
        </Field>
        <Field label={t("ops.fleet.license")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.license")}
              {...p}
              value={form.license}
              onChange={(e) => setForm({ ...form, license: e.target.value.toUpperCase() })}
            />
          )}
        </Field>
        {driver ? (
          <Field label={t("common.status")}>
            {(p) => (
              <Select
                {...p}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
              >
                {(["available", "inactive"] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`statuses.driver.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

export default function OperatorFleetPage() {
  const t = useT();
  const [tab, setTab] = useState<"buses" | "drivers">("buses");
  const buses = useBuses();
  const drivers = useDrivers();
  const [bus, setBus] = useState<BusDTO | null | "new">(null);
  const [driver, setDriver] = useState<DriverDTO | null | "new">(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.fleet.title")}
        actions={
          tab === "buses" ? (
            <Button onClick={() => setBus("new")}>
              <Plus aria-hidden />
              {t("ops.fleet.addBus")}
            </Button>
          ) : (
            <Button onClick={() => setDriver("new")}>
              <Plus aria-hidden />
              {t("ops.fleet.addDriver")}
            </Button>
          )
        }
      />
      <Segmented
        label={t("ops.fleet.title")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "buses", label: t("ops.fleet.tabs.buses") },
          { value: "drivers", label: t("ops.fleet.tabs.drivers") },
        ]}
      />
      <TableCard>
        {tab === "buses" ? (
          buses.isLoading ? (
            <PageLoader />
          ) : !buses.data?.length ? (
            <EmptyState icon={<Bus className="size-5" />} title={t("ops.fleet.noBuses")} />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t("ops.fleet.plate")}</Th>
                  <Th>{t("ops.fleet.model")}</Th>
                  <Th>{t("ops.fleet.seats")}</Th>
                  <Th>{t("ops.fleet.upcoming")}</Th>
                  <Th>{t("ops.fleet.status")}</Th>
                  <Th>
                    <span className="sr-only">{t("common.actions")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {buses.data.map((b) => (
                  <Tr key={b.id}>
                    <Td className="font-mono font-medium">{b.plateNumber}</Td>
                    <Td className="text-sm text-muted">{b.model ?? "—"}</Td>
                    <Td className="tabular">{b.totalSeats}</Td>
                    <Td className="tabular">{b.upcomingTrips}</Td>
                    <Td>
                      <StatusBadge kind="bus" status={b.status} />
                    </Td>
                    <Td className="text-right">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        aria-label={t("ops.fleet.editBus")}
                        onClick={() => setBus(b)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )
        ) : drivers.isLoading ? (
          <PageLoader />
        ) : !drivers.data?.length ? (
          <EmptyState icon={<UserRound className="size-5" />} title={t("ops.fleet.noDrivers")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("ops.fleet.driverName")}</Th>
                <Th>{t("common.phone")}</Th>
                <Th>{t("ops.fleet.license")}</Th>
                <Th>{t("ops.fleet.upcoming")}</Th>
                <Th>{t("common.status")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {drivers.data.map((d) => (
                <Tr key={d.id}>
                  <Td className="font-medium">{d.name}</Td>
                  <Td className="text-sm tabular">{formatPhone(d.phone)}</Td>
                  <Td className="font-mono text-sm">{d.licenseNumber}</Td>
                  <Td className="tabular">{d.upcomingTrips}</Td>
                  <Td>
                    <StatusBadge kind="driver" status={d.status} />
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <ButtonLink href={`/operator/fleet/drivers/${d.id}`} variant="ghost" size="sm">
                      <ScrollText aria-hidden />
                      {t("ops.driverLog.open")}
                    </ButtonLink>
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("ops.fleet.editDriver")}
                      onClick={() => setDriver(d)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </TableCard>
      <BusDialog
        bus={bus === "new" ? null : bus}
        open={bus !== null}
        onOpenChange={(o) => !o && setBus(null)}
      />
      <DriverDialog
        driver={driver === "new" ? null : driver}
        open={driver !== null}
        onOpenChange={(o) => !o && setDriver(null)}
      />
    </div>
  );
}

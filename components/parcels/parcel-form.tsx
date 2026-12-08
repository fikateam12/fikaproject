"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { AmountInput, Field, Input, PhoneInput, Select } from "@/components/ui/form";
import { Chips, Segmented } from "@/components/ui/segmented";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { type QueuedParcel, queueOfflineParcel } from "@/lib/parcel-offline";
import { randomKey } from "@/lib/utils";
import { formatRwf, normalizeRwPhone } from "@/shared/money";
import type { LocationDTO, ParcelRateDTO, ParcelReceiptDTO } from "@/shared/types";

// The parcel logging form (SRS 6.2.1 stages 1–3): sender and receiver, the destination branch,
// what is sent, the fee agreed with the sender (a guide price can fill it in) and how it was paid.
// The agent, company, date and time are stamped by the API. At a station desk, a parcel logged
// while offline is kept on the device under a reserved parcel ID (6.2.3 B).

export type LoggedParcel =
  | { kind: "online"; receipt: ParcelReceiptDTO }
  | { kind: "offline"; parcel: QueuedParcel };

const STATIONS_KEY = "fika_parcel_stations";

/** Bus parks, kept on the device so the form works offline. */
function useStations() {
  return useQuery({
    queryKey: ["stations"],
    queryFn: async () => {
      try {
        const stations = await apiFetch<LocationDTO[]>("/stations");
        try {
          localStorage.setItem(STATIONS_KEY, JSON.stringify(stations));
        } catch {
          // Storage blocked: online only.
        }
        return stations;
      } catch (err) {
        const cached = (() => {
          try {
            return JSON.parse(localStorage.getItem(STATIONS_KEY) ?? "null") as LocationDTO[] | null;
          } catch {
            return null;
          }
        })();
        if (cached && err instanceof ApiError && err.code === "NETWORK") return cached;
        throw err;
      }
    },
    staleTime: 60 * 60_000,
  });
}

const EMPTY = {
  originStationId: "",
  destinationStationId: "",
  senderName: "",
  senderPhone: "",
  receiverName: "",
  receiverPhone: "",
  description: "",
  fee: "",
  paymentMethod: "cash" as "cash" | "momo",
};

export function ParcelForm({
  stationId,
  rates,
  deskClosed,
  onLogged,
}: {
  /** The desk's bus park; without it (agency owner) the origin is chosen in the form. */
  stationId: string | null;
  rates: ParcelRateDTO[];
  deskClosed?: boolean;
  onLogged: (logged: LoggedParcel) => void;
}) {
  const t = useT();
  const stations = useStations();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const choices = (stations.data ?? []).filter((s) => s.id !== (stationId ?? form.originStationId));

  const senderPhone = normalizeRwPhone(form.senderPhone);
  const receiverPhone = normalizeRwPhone(form.receiverPhone);
  // The receiver collects with their own phone and pickup code, so it can't be the sender's number.
  const samePhone = !!senderPhone && senderPhone === receiverPhone;
  const fee = Number(form.fee);
  const ready =
    !deskClosed &&
    (stationId || form.originStationId) &&
    form.destinationStationId &&
    form.senderName.trim().length >= 2 &&
    senderPhone &&
    form.receiverName.trim().length >= 2 &&
    receiverPhone &&
    !samePhone &&
    form.description.trim().length >= 2 &&
    form.fee !== "" &&
    Number.isInteger(fee) &&
    fee >= 0;

  const submit = useMutation({
    mutationFn: async (): Promise<LoggedParcel> => {
      const body = {
        originStationId: stationId ? null : form.originStationId,
        destinationStationId: form.destinationStationId,
        senderName: form.senderName.trim(),
        senderPhone: senderPhone as string,
        receiverName: form.receiverName.trim(),
        receiverPhone: receiverPhone as string,
        description: form.description.trim(),
        feeRwf: fee,
        paymentMethod: form.paymentMethod,
      };
      try {
        const receipt = await apiFetch<ParcelReceiptDTO>("/desk/parcels", {
          method: "POST",
          headers: { "x-idempotency-key": randomKey() },
          body,
        });
        return { kind: "online", receipt };
      } catch (err) {
        if (!(stationId && err instanceof ApiError && err.code === "NETWORK")) throw err;
        const queued = await queueOfflineParcel({
          destinationStationId: body.destinationStationId,
          destinationName: stations.data?.find((s) => s.id === body.destinationStationId)?.name ?? "",
          senderName: body.senderName,
          senderPhone: body.senderPhone,
          receiverName: body.receiverName,
          receiverPhone: body.receiverPhone,
          description: body.description,
          feeRwf: body.feeRwf,
          paymentMethod: body.paymentMethod,
        });
        if (!queued) throw new Error(t("parcels.form.noReservedCodes"));
        return { kind: "offline", parcel: queued };
      }
    },
    onSuccess: (logged) => {
      setForm({ ...EMPTY, originStationId: form.originStationId });
      setError(null);
      onLogged(logged);
    },
    onError: (err) => setError(err instanceof ApiError ? errorMessage(err, t) : (err as Error).message),
  });

  return (
    <Card>
      <CardBody>
        <form
          className="grid gap-5 lg:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) submit.mutate();
          }}
        >
          {deskClosed ? (
            <Alert tone="warning" title={t("parcels.form.deskClosed")} className="lg:col-span-2" />
          ) : null}
          <fieldset className="space-y-4">
            <legend className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">
              {t("parcels.form.sender")}
            </legend>
            <Field label={t("parcels.form.name")}>
              {(p) => (
                <Input
                  {...p}
                  value={form.senderName}
                  onChange={(e) => set({ senderName: e.target.value })}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field label={t("parcels.form.phone")}>
              {(p) => (
                <PhoneInput
                  {...p}
                  value={form.senderPhone}
                  onChange={(e) => set({ senderPhone: e.target.value })}
                />
              )}
            </Field>
          </fieldset>
          <fieldset className="space-y-4">
            <legend className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">
              {t("parcels.form.receiver")}
            </legend>
            <Field label={t("parcels.form.name")}>
              {(p) => (
                <Input
                  {...p}
                  value={form.receiverName}
                  onChange={(e) => set({ receiverName: e.target.value })}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field
              label={t("parcels.form.phone")}
              error={samePhone ? t("errors.PARCEL_SAME_PHONE") : undefined}
            >
              {(p) => (
                <PhoneInput
                  {...p}
                  value={form.receiverPhone}
                  onChange={(e) => set({ receiverPhone: e.target.value })}
                />
              )}
            </Field>
          </fieldset>
          {stationId ? null : (
            <Field label={t("parcels.form.origin")}>
              {(p) => (
                <Select
                  {...p}
                  value={form.originStationId}
                  onChange={(e) => set({ originStationId: e.target.value })}
                >
                  <option value="">{t("parcels.form.chooseStation")}</option>
                  {(stations.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label={t("parcels.form.destination")}>
            {(p) => (
              <Select
                {...p}
                value={form.destinationStationId}
                onChange={(e) => set({ destinationStationId: e.target.value })}
              >
                <option value="">{t("parcels.form.chooseStation")}</option>
                {choices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("parcels.form.description")} className="lg:col-span-2">
            {(p) => (
              <Input
                {...p}
                value={form.description}
                maxLength={300}
                placeholder={t("parcels.form.descriptionPlaceholder")}
                onChange={(e) => set({ description: e.target.value })}
              />
            )}
          </Field>
          <div className="space-y-2 lg:col-span-2">
            {rates.length ? (
              <Chips
                label={t("parcels.report.rates")}
                size="sm"
                value={
                  rates.find((r) => String(r.feeRwf) === form.fee && r.label === form.description)?.id ?? ""
                }
                options={rates.map((r) => ({ value: r.id, label: `${r.label} · ${formatRwf(r.feeRwf)}` }))}
                onChange={(id) => {
                  const rate = rates.find((r) => r.id === id);
                  if (rate) set({ fee: String(rate.feeRwf), description: form.description || rate.label });
                }}
              />
            ) : null}
            <Field label={t("parcels.form.fee")} hint={t("parcels.form.feeHint")}>
              {(p) => (
                <AmountInput
                  placeholder={t("placeholders.amountRwf")}
                  {...p}
                  maxDigits={8}
                  value={form.fee}
                  onValueChange={(fee) => set({ fee })}
                  className="max-w-xs text-lg font-semibold tabular"
                />
              )}
            </Field>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("parcels.form.payment")}</p>
            <Segmented
              label={t("parcels.form.payment")}
              value={form.paymentMethod}
              onChange={(paymentMethod) => set({ paymentMethod })}
              options={[
                { value: "cash", label: t("parcels.payment.cash") },
                { value: "momo", label: t("parcels.payment.momo") },
              ]}
            />
          </div>
          {error ? <Alert tone="error" title={error} className="lg:col-span-2" /> : null}
          <div className="lg:col-span-2">
            <Button type="submit" size="lg" disabled={!ready || submit.isPending} loading={submit.isPending}>
              {t("parcels.form.submit")}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

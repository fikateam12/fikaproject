"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import type { PrintableParcel } from "@/components/station/print";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { ParcelDetailDTO, ParcelDTO, ParcelReceiptDTO } from "@/shared/types";
import { ParcelList } from "./parcel-list";
import { printableOfReceipt, ReceiptPanel } from "./receipt-panel";

// Lost receipt recovery (SRS 6.2.2 A): find a parcel by sender phone, receiver phone or parcel ID,
// see its custody history, and reissue its receipt: a [DUPLICATE REPRINT] on the desk printer or
// the digital receipt by WhatsApp. Each reissue is an audit entry. Desks and agency owners can also
// move the parcel and flag or resolve a dispute; FIKA can resend, not print (6.3.2).

export function ParcelLookup({
  mode,
  stationId,
  onPrint,
}: {
  mode: "desk" | "owner" | "admin";
  /** The desk's bus park, to offer "Put on bus" or "Arrived" where they apply. */
  stationId?: string | null;
  onPrint?: (parcel: PrintableParcel) => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [reissued, setReissued] = useState<ParcelReceiptDTO | null>(null);
  const [note, setNote] = useState("");

  const results = useQuery({
    queryKey: ["parcels", "search", term],
    queryFn: () => apiFetch<ParcelDTO[]>("/parcels/search", { query: { q: term } }),
    enabled: term.length >= 3,
  });
  const detail = useQuery({
    queryKey: ["parcels", "detail", openId],
    queryFn: () => apiFetch<ParcelDetailDTO>(`/parcels/${openId}`),
    enabled: !!openId,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["parcels"] });

  const reissue = useMutation({
    mutationFn: (kind: "reprint" | "resend") =>
      apiFetch<ParcelReceiptDTO>(`/parcels/${openId}/${kind}`, { method: "POST" }),
    onSuccess: (receipt, kind) => {
      setReissued(receipt);
      if (kind === "reprint") onPrint?.(printableOfReceipt(receipt));
      refresh();
    },
    onError: (err) => toastError(err, t),
  });
  const act = useMutation({
    mutationFn: (action: { path: string; body?: Record<string, string> }) =>
      apiFetch<ParcelDTO>(`/parcels/${openId}/${action.path}`, { method: "POST", body: action.body }),
    onSuccess: () => {
      setNote("");
      refresh();
    },
    onError: (err) => toastError(err, t),
  });

  const parcel = detail.data?.parcel;
  const staff = mode !== "admin";
  const openDispute = parcel?.dispute && !parcel.dispute.resolvedAt;

  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setTerm(q.trim());
          setOpenId(null);
          setReissued(null);
        }}
      >
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("parcels.search.placeholder")}
          aria-label={t("parcels.search.placeholder")}
          className="max-w-md"
        />
        <Button type="submit" disabled={q.trim().length < 3}>
          <Search aria-hidden />
          {t("common.search")}
        </Button>
      </form>

      {results.isError ? <Alert tone="error" title={errorMessage(results.error, t)} /> : null}
      {results.data ? (
        <Card>
          <ParcelList
            parcels={results.data}
            empty={t("parcels.search.empty")}
            onOpen={(p) => {
              setOpenId(p.id);
              setReissued(null);
            }}
          />
        </Card>
      ) : null}

      {openId && detail.isLoading ? <PageLoader /> : null}
      {parcel ? (
        <Card>
          <CardHeader
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{parcel.code}</span>
                <StatusBadge kind="parcel" status={parcel.status} />
              </span>
            }
            subtitle={`${parcel.company.name} · ${parcel.origin.name} → ${parcel.destination.name}`}
          />
          <CardBody className="space-y-5">
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-muted">{t("parcels.form.sender")}</dt>
                <dd>
                  {parcel.sender.name} · {parcel.sender.phone}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.form.receiver")}</dt>
                <dd>
                  {parcel.receiver.name} · {parcel.receiver.phone}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.form.description")}</dt>
                <dd>
                  {parcel.description} · {formatRwf(parcel.feeRwf)} (
                  {t(`parcels.payment.${parcel.paymentMethod}`)})
                </dd>
              </div>
            </dl>
            {parcel.dispute ? (
              <Alert
                tone={openDispute ? "error" : "success"}
                title={openDispute ? t("parcels.search.disputed") : t("parcels.search.resolved")}
              >
                {parcel.dispute.reason}
                {parcel.dispute.resolution ? ` → ${parcel.dispute.resolution}` : ""}
              </Alert>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {staff ? (
                <Button onClick={() => reissue.mutate("reprint")} loading={reissue.isPending}>
                  {t("parcels.receipt.reprint")}
                </Button>
              ) : null}
              <Button variant="outline" onClick={() => reissue.mutate("resend")} loading={reissue.isPending}>
                {t("parcels.search.resend")}
              </Button>
              {staff && parcel.status === "logged" && (mode === "owner" || stationId === parcel.origin.id) ? (
                <Button
                  variant="outline"
                  onClick={() => act.mutate({ path: "dispatch" })}
                  loading={act.isPending}
                >
                  {t("parcels.markDispatched")}
                </Button>
              ) : null}
              {staff &&
              (parcel.status === "logged" || parcel.status === "in_transit") &&
              (mode === "owner" || stationId === parcel.destination.id) ? (
                <Button
                  variant="outline"
                  onClick={() => act.mutate({ path: "arrive" })}
                  loading={act.isPending}
                >
                  {t("parcels.markArrived")}
                </Button>
              ) : null}
            </div>

            {staff ? (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (note.trim().length >= 3) {
                    act.mutate(
                      openDispute
                        ? { path: "resolve", body: { resolution: note.trim() } }
                        : { path: "dispute", body: { reason: note.trim() } },
                    );
                  }
                }}
              >
                <Field
                  label={openDispute ? t("parcels.search.resolution") : t("parcels.search.disputeReason")}
                >
                  {(p) => (
                    <Textarea
                      placeholder={t("placeholders.note")}
                      {...p}
                      rows={2}
                      value={note}
                      maxLength={500}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  variant={openDispute ? "primary" : "danger"}
                  disabled={note.trim().length < 3}
                >
                  {openDispute ? t("parcels.search.resolve") : t("parcels.search.dispute")}
                </Button>
              </form>
            ) : null}

            <div>
              <p className="mb-2 font-semibold">{t("parcels.search.history")}</p>
              <ol className="space-y-1.5 text-sm">
                {detail.data?.events.map((e) => (
                  <li key={`${e.event}-${e.at}`} className="flex flex-wrap gap-x-2">
                    <span className="tabular text-muted">{formatDateTime(e.at, locale)}</span>
                    <span className="font-medium">{t(`parcels.search.events.${e.event}`)}</span>
                    <span className="text-muted">
                      {[e.actor, e.station, e.offline ? t("parcels.search.offline") : null, e.details]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {reissued ? (
        <ReceiptPanel
          printable={printableOfReceipt(reissued)}
          receipt={reissued}
          onPrint={staff && onPrint ? () => onPrint(printableOfReceipt(reissued)) : undefined}
        />
      ) : null}
    </div>
  );
}

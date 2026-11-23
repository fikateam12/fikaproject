"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatPhone, formatRwf } from "@/shared/money";
import { formatClock, kigaliDate } from "@/shared/time";
import type { DeskConflictDTO, DeskLedgerDTO, DeskReconciliationDTO } from "@/shared/types";

// The cashier's drawer for today (SRS 2.1, 2.2 "Daily Cash Reconciliation"): every cash movement,
// offline sales that found the bus full, and the end-of-day count. The ledger can't be edited; once
// the day is closed the desk can't sell again until tomorrow.

const signed = (amount: number) => (amount > 0 ? `+${formatRwf(amount)}` : formatRwf(amount));

function Conflicts({ conflicts }: { conflicts: DeskConflictDTO[] }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const refund = useMutation({
    mutationFn: (id: string) => apiFetch(`/desk/conflicts/${id}/refund`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["desk"] }),
    onError: (err) => toastError(err, t),
  });
  return (
    <Card className="border-amber-300">
      <CardHeader title={t("desk.cash.conflicts")} subtitle={t("desk.cash.conflictsHint")} />
      <CardBody>
        <ul className="divide-y divide-line">
          {conflicts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {formatClock(c.trip.departureAt)} {c.trip.origin.name} → {c.trip.destination.name}
                </p>
                <p className="text-sm text-muted">
                  {c.passengerName ?? formatPhone(c.passengerPhone)} ·{" "}
                  {t("common.places", { count: c.seats })} · {formatClock(c.recordedAt)}
                </p>
              </div>
              <span className="text-lg font-bold tabular">{formatRwf(c.amountRwf)}</span>
              <Button
                variant="outline"
                loading={refund.isPending && refund.variables === c.id}
                disabled={refund.isPending}
                onClick={() => refund.mutate(c.id)}
              >
                {t("desk.cash.markRefunded")}
              </Button>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function CloseDay({ ledger }: { ledger: DeskLedgerDTO }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const countedRwf = counted === "" ? null : Number(counted);
  const close = useMutation({
    mutationFn: () =>
      apiFetch<DeskReconciliationDTO>("/desk/close", {
        method: "POST",
        body: { date: ledger.date, countedRwf, note: note.trim() || null },
      }),
    onSuccess: () => {
      setConfirming(false);
      toast.success(t("desk.cash.closed"));
      void queryClient.invalidateQueries({ queryKey: ["desk"] });
    },
  });
  const valid = countedRwf !== null && Number.isInteger(countedRwf) && countedRwf >= 0;
  return (
    <Card>
      <CardHeader title={t("desk.cash.close")} />
      <CardBody className="space-y-4">
        <Field label={t("desk.cash.counted")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.cashCounted")}
              {...p}
              inputMode="numeric"
              value={counted}
              onChange={(e) => setCounted(e.target.value.replace(/\D/g, ""))}
              className="h-12 text-xl font-semibold tabular"
            />
          )}
        </Field>
        <Field label={t("desk.cash.note")} optional={t("common.optional")}>
          {(p) => (
            <Textarea
              placeholder={t("placeholders.note")}
              {...p}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        {valid ? (
          <p className="font-medium tabular">
            {t("desk.cash.difference", { amount: signed(countedRwf - ledger.totals.expectedRwf) })}
          </p>
        ) : null}
        <Button size="lg" block disabled={!valid} onClick={() => setConfirming(true)}>
          <Lock aria-hidden />
          {t("desk.cash.close")}
        </Button>
      </CardBody>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("desk.cash.close")}
        body={t("desk.cash.confirmClose")}
        confirmLabel={t("desk.cash.close")}
        loading={close.isPending}
        onConfirm={() => close.mutate()}
      >
        {close.error ? <Alert tone="error" title={errorMessage(close.error, t)} /> : null}
      </ConfirmDialog>
    </Card>
  );
}

export default function CashPage() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const ledger = useQuery({
    queryKey: ["desk", "ledger", today],
    queryFn: () => apiFetch<DeskLedgerDTO>("/desk/ledger", { query: { date: today } }),
  });

  if (ledger.isLoading) return <PageLoader />;
  if (!ledger.data) return <Alert tone="error" title={errorMessage(ledger.error, t)} />;
  const { totals, reconciliation, entries, openConflicts } = ledger.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("desk.cash.title")}
        subtitle={t("desk.cash.subtitle", {
          station: ledger.data.station.name,
          date: formatDate(today, locale),
        })}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("desk.cash.expected")} value={formatRwf(totals.expectedRwf)} highlight />
        <StatCard label={t("desk.cash.sales")} value={formatRwf(totals.salesRwf)} />
        <StatCard label={t("desk.cash.refunds")} value={formatRwf(totals.refundsRwf)} />
        <StatCard label={t("desk.cash.tickets")} value={totals.tickets} />
      </div>

      {openConflicts.length ? <Conflicts conflicts={openConflicts} /> : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("desk.cash.entries")}</h2>
          {entries.length ? (
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("common.time")}</Th>
                    <Th>{t("ticket.reference")}</Th>
                    <Th>{t("ticket.traveler")}</Th>
                    <Th>{t("ticket.seat")}</Th>
                    <Th className="text-right">{t("common.amount")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <Tr key={entry.id}>
                      <Td className="tabular">{formatClock(entry.recordedAt)}</Td>
                      <Td>
                        {entry.type === "refund" ? (
                          <Badge tone="warning">{t("desk.cash.refundEntry")}</Badge>
                        ) : (
                          <span className="tabular">{entry.bookingReference ?? "—"}</span>
                        )}
                        {entry.offline ? (
                          <Badge tone="neutral" className="ml-2">
                            {t("desk.cash.offlineSale")}
                          </Badge>
                        ) : null}
                      </Td>
                      <Td>{entry.passengerName ?? "—"}</Td>
                      <Td className="tabular">{entry.seats.join(", ") || "—"}</Td>
                      <Td className="text-right font-semibold tabular">{signed(entry.amountRwf)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          ) : (
            <EmptyState title={t("desk.cash.noEntries")} />
          )}
        </section>

        {reconciliation ? (
          <Alert
            tone={reconciliation.differenceRwf < 0 ? "warning" : "success"}
            title={t("desk.cash.closed")}
          >
            {t("desk.cash.closedSummary", {
              time: formatClock(reconciliation.closedAt),
              counted: formatRwf(reconciliation.countedRwf),
              expected: formatRwf(reconciliation.expectedRwf),
              difference: signed(reconciliation.differenceRwf),
            })}
            {reconciliation.note ? <p className="mt-1">{reconciliation.note}</p> : null}
          </Alert>
        ) : (
          <CloseDay ledger={ledger.data} />
        )}
      </div>
    </div>
  );
}

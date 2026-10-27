"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader, StatCard } from "@/components/ui/card";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch, downloadFile } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import { addDays, formatClock, kigaliDate } from "@/shared/time";
import type { CompanyCashDTO } from "@/shared/types";

// Cash taken at the company's station desks and each cashier's end-of-day count (SRS 2.1
// "real-time ... cash reconciliations"), with a CSV export for the accountant.

const signed = (amount: number) => (amount > 0 ? `+${formatRwf(amount)}` : formatRwf(amount));

export default function OperatorCashPage() {
  const t = useT();
  const today = kigaliDate();
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const cash = useQuery({
    queryKey: ["operator", "cash", date],
    queryFn: () => apiFetch<CompanyCashDTO>("/operator/cash", { query: { date } }),
    refetchInterval: 60_000,
  });
  const exportCsv = useMutation({
    mutationFn: () => downloadFile("/operator/cash/export", `fika-cash-${from}-to-${to}.csv`, { from, to }),
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("cashViews.title")}
        subtitle={t("cashViews.operatorSubtitle")}
        actions={
          <Field label={t("cashViews.date")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value || today)}
              />
            )}
          </Field>
        }
      />
      {cash.isLoading ? (
        <PageLoader />
      ) : !cash.data ? (
        <Alert tone="error" title={errorMessage(cash.error, t)} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={t("cashViews.columns.expected")}
              value={formatRwf(cash.data.totals.expectedRwf)}
              highlight
            />
            <StatCard label={t("cashViews.columns.sales")} value={formatRwf(cash.data.totals.salesRwf)} />
            <StatCard label={t("cashViews.columns.refunds")} value={formatRwf(cash.data.totals.refundsRwf)} />
            <StatCard
              label={t("cashViews.columns.difference")}
              value={signed(cash.data.totals.differenceRwf)}
              hintTone={cash.data.totals.differenceRwf < 0 ? "error" : "muted"}
            />
          </div>
          {cash.data.desks.length ? (
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("cashViews.columns.busPark")}</Th>
                    <Th>{t("cashViews.columns.cashier")}</Th>
                    <Th className="text-right">{t("cashViews.columns.tickets")}</Th>
                    <Th className="text-right">{t("cashViews.columns.expected")}</Th>
                    <Th className="text-right">{t("cashViews.columns.counted")}</Th>
                    <Th className="text-right">{t("cashViews.columns.difference")}</Th>
                    <Th>{t("cashViews.columns.closed")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {cash.data.desks.map((desk) => (
                    <Tr key={`${desk.station.id}-${desk.cashier.id}`}>
                      <Td>{desk.station.name}</Td>
                      <Td>{desk.cashier.name}</Td>
                      <Td className="text-right tabular">{desk.tickets}</Td>
                      <Td className="text-right tabular">{formatRwf(desk.expectedRwf)}</Td>
                      <Td className="text-right tabular">
                        {desk.reconciliation ? formatRwf(desk.reconciliation.countedRwf) : "—"}
                      </Td>
                      <Td
                        className={
                          desk.reconciliation && desk.reconciliation.differenceRwf < 0
                            ? "text-right font-semibold text-error-ink tabular"
                            : "text-right tabular"
                        }
                      >
                        {desk.reconciliation ? signed(desk.reconciliation.differenceRwf) : "—"}
                      </Td>
                      <Td>
                        {desk.reconciliation ? (
                          <span className="tabular">{formatClock(desk.reconciliation.closedAt)}</span>
                        ) : (
                          <Badge tone="warning">{t("cashViews.open")}</Badge>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          ) : (
            <EmptyState title={t("cashViews.empty")} />
          )}
        </>
      )}
      <section className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-paper p-5">
        <Field label={t("cashViews.from")}>
          {(p) => (
            <Input {...p} type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} />
          )}
        </Field>
        <Field label={t("cashViews.to")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              min={from}
              max={today}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
        <Button
          variant="outline"
          loading={exportCsv.isPending}
          disabled={!from || !to}
          onClick={() => exportCsv.mutate()}
        >
          <Download aria-hidden />
          {t("cashViews.export")}
        </Button>
      </section>
    </div>
  );
}

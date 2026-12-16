"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { BarChart } from "@/components/ui/charts";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch, downloadFile } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { printReport } from "@/lib/print-report";
import { formatRwf, formatRwfCompact } from "@/shared/money";
import { addDays, kigaliDate } from "@/shared/time";
import type { RevenueLineDTO, RevenueReportDTO } from "@/shared/types";

// Revenue reports (SRS 2.1 "ticket revenue breakdowns, company-wide financial export (CSV/Excel),
// daily reconciliation summaries"). Mobile Money is still simulated.

const signed = (amount: number) => (amount > 0 ? `+${formatRwf(amount)}` : formatRwf(amount));

function Breakdown({
  title,
  column,
  rows,
}: {
  title: string;
  column: string;
  rows: (RevenueLineDTO & { key: string; label: string })[];
}) {
  const { t } = useI18n();
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <TableCard>
        <Table>
          <thead>
            <tr>
              <Th>{column}</Th>
              <Th className="text-right">{t("ops.reports.bookings")}</Th>
              <Th className="text-right">{t("ops.reports.gross")}</Th>
              <Th className="text-right">{t("ops.reports.fees")}</Th>
              <Th className="text-right">{t("ops.reports.net")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.key}>
                <Td className="font-medium">{r.label}</Td>
                <Td className="text-right tabular">{r.bookings}</Td>
                <Td className="text-right tabular">{formatRwf(r.grossRwf)}</Td>
                <Td className="text-right tabular">{formatRwf(r.feesRwf)}</Td>
                <Td className="text-right font-semibold tabular">{formatRwf(r.netRwf)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableCard>
    </section>
  );
}

export default function OperatorReportsPage() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const tooLong = addDays(from, 91) < to;
  const report = useQuery({
    queryKey: ["operator", "reports", from, to],
    queryFn: () => apiFetch<RevenueReportDTO>("/operator/reports/revenue", { query: { from, to } }),
    enabled: !!from && !!to && from <= to && !tooLong,
  });
  const download = useMutation({
    mutationFn: (format: "xlsx" | "csv") =>
      downloadFile("/operator/reports/revenue/export", `fika-revenue-${from}-to-${to}.${format}`, {
        from,
        to,
        format,
      }),
    onError: (err) => toastError(err, t),
  });

  const data = report.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.reports.title")}
        actions={
          <>
            <Field label={t("ops.reports.from")}>
              {(p) => (
                <Input {...p} type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} />
              )}
            </Field>
            <Field label={t("ops.reports.to")}>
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
              className="self-end"
              disabled={!data}
              loading={download.isPending && download.variables === "xlsx"}
              onClick={() => download.mutate("xlsx")}
            >
              <FileSpreadsheet aria-hidden />
              {t("ops.reports.excel")}
            </Button>
            <Button
              variant="ghost"
              className="self-end"
              disabled={!data}
              loading={download.isPending && download.variables === "csv"}
              onClick={() => download.mutate("csv")}
            >
              <Download aria-hidden />
              {t("ops.reports.csv")}
            </Button>
            <Button variant="ghost" className="print-hide self-end" disabled={!data} onClick={printReport}>
              <FileText aria-hidden />
              {t("ops.reports.pdf")}
            </Button>
          </>
        }
      />
      {tooLong ? <Alert tone="warning" title={t("ops.reports.tooLong")} /> : null}
      {report.isLoading ? (
        <PageLoader />
      ) : report.error ? (
        <Alert tone="error" title={errorMessage(report.error, t)} />
      ) : !data ? null : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label={t("ops.reports.gross")}
              value={formatRwf(data.totals.grossRwf)}
              hint={`${t("ops.reports.seats")}: ${data.totals.seats}`}
              highlight
            />
            <StatCard label={t("ops.reports.momo")} value={formatRwf(data.totals.momoRwf)} />
            <StatCard label={t("ops.reports.cash")} value={formatRwf(data.totals.cashRwf)} />
            <StatCard label={t("ops.reports.fees")} value={formatRwf(data.totals.feesRwf)} />
            <StatCard label={t("ops.reports.net")} value={formatRwf(data.totals.netRwf)} />
          </div>
          {data.totals.bookings === 0 ? <EmptyState title={t("ops.reports.empty")} /> : null}

          <section className="rounded-card border border-line bg-paper">
            <CardHeader title={t("ops.reports.daily")} />
            <CardBody>
              <BarChart
                caption={t("ops.reports.daily")}
                format={formatRwfCompact}
                data={data.days.map((d) => ({
                  label: d.date,
                  value: d.grossRwf,
                  display: formatDate(d.date, locale, { day: "numeric", month: "short", year: undefined }),
                }))}
              />
            </CardBody>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("ops.reports.byDay")}</h2>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("ops.reports.day")}</Th>
                    <Th className="text-right">{t("ops.reports.bookings")}</Th>
                    <Th className="text-right">{t("ops.reports.momo")}</Th>
                    <Th className="text-right">{t("ops.reports.cash")}</Th>
                    <Th className="text-right">{t("ops.reports.fees")}</Th>
                    <Th className="text-right">{t("ops.reports.deskCash")}</Th>
                    <Th className="text-right">{t("ops.reports.desksClosed")}</Th>
                    <Th className="text-right">{t("ops.reports.counted")}</Th>
                    <Th className="text-right">{t("ops.reports.difference")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.days].reverse().map((d) => (
                    <Tr key={d.date}>
                      <Td className="whitespace-nowrap">
                        {formatDate(d.date, locale, { weekday: "short" })}
                      </Td>
                      <Td className="text-right tabular">{d.bookings}</Td>
                      <Td className="text-right tabular">{formatRwf(d.momoRwf)}</Td>
                      <Td className="text-right tabular">{formatRwf(d.cashRwf)}</Td>
                      <Td className="text-right tabular">{formatRwf(d.feesRwf)}</Td>
                      <Td className="text-right tabular">{formatRwf(d.desk.cashRwf)}</Td>
                      <Td className="text-right tabular">
                        {d.desk.desks ? `${d.desk.desksClosed}/${d.desk.desks}` : "—"}
                      </Td>
                      <Td className="text-right tabular">
                        {d.desk.desksClosed ? formatRwf(d.desk.countedRwf) : "—"}
                      </Td>
                      <Td
                        className={
                          d.desk.differenceRwf < 0
                            ? "text-right font-semibold text-error-ink tabular"
                            : "text-right tabular"
                        }
                      >
                        {d.desk.desksClosed ? signed(d.desk.differenceRwf) : "—"}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          </section>

          <div className="grid items-start gap-6 xl:grid-cols-2">
            <Breakdown
              title={t("ops.reports.byRoute")}
              column={t("ops.reports.route")}
              rows={data.routes.map((r) => ({ ...r, key: r.route.id, label: r.route.name }))}
            />
            <div className="space-y-6">
              <Breakdown
                title={t("ops.reports.byChannel")}
                column={t("ops.reports.channel")}
                rows={data.channels.map((r) => ({
                  ...r,
                  key: r.channel,
                  label: t(`ops.reports.channels.${r.channel}`),
                }))}
              />
              <Breakdown
                title={t("ops.reports.byMethod")}
                column={t("ops.reports.method")}
                rows={data.methods.map((r) => ({
                  ...r,
                  key: r.method,
                  label: t(`ops.reports.methods.${r.method}`),
                }))}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

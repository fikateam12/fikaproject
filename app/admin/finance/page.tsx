"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { FinanceTabs } from "@/components/portal/finance-tabs";
import { CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { BarChart } from "@/components/ui/charts";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf, formatRwfCompact } from "@/shared/money";
import { addDays, kigaliDate } from "@/shared/time";
import type { FinanceOverviewDTO, RevenueLineDTO } from "@/shared/types";

// System-wide transaction volume and FIKA's revenue (SRS 2.1 "Financial Clearinghouse").

function Lines({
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
              <Th className="text-right">{t("backoffice.finance.overview.momo")}</Th>
              <Th className="text-right">{t("backoffice.finance.overview.cash")}</Th>
              <Th className="text-right">{t("backoffice.finance.overview.revenue")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.key}>
                <Td className="font-medium">{r.label}</Td>
                <Td className="text-right tabular">{r.bookings}</Td>
                <Td className="text-right tabular">{formatRwf(r.momoRwf)}</Td>
                <Td className="text-right tabular">{formatRwf(r.cashRwf)}</Td>
                <Td className="text-right font-semibold tabular">{formatRwf(r.feesRwf)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableCard>
    </section>
  );
}

export default function FinanceOverviewPage() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const overview = useQuery({
    queryKey: ["admin", "finance", "overview", from, to],
    queryFn: () => apiFetch<FinanceOverviewDTO>("/admin/finance/overview", { query: { from, to } }),
    enabled: !!from && !!to && from <= to && addDays(from, 91) >= to,
  });
  const data = overview.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.finance.overview.title")}
        subtitle={t("backoffice.finance.overview.subtitle")}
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
          </>
        }
      />
      <FinanceTabs />
      {addDays(from, 91) < to ? <Alert tone="warning" title={t("ops.reports.tooLong")} /> : null}
      {overview.isLoading ? (
        <PageLoader />
      ) : overview.error ? (
        <Alert tone="error" title={errorMessage(overview.error, t)} />
      ) : !data ? null : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label={t("backoffice.finance.overview.gross")}
              value={formatRwf(data.totals.grossRwf)}
              highlight
            />
            <StatCard label={t("backoffice.finance.overview.momo")} value={formatRwf(data.totals.momoRwf)} />
            <StatCard label={t("backoffice.finance.overview.cash")} value={formatRwf(data.totals.cashRwf)} />
            <StatCard
              label={t("backoffice.finance.overview.revenue")}
              value={formatRwf(data.totals.feesRwf)}
            />
            <Link href="/admin/finance/reconciliation" className="block">
              <StatCard
                label={t("backoffice.finance.overview.mismatches")}
                value={data.openDiscrepancies}
                hintTone={data.openDiscrepancies ? "error" : "muted"}
              />
            </Link>
            <Link href="/admin/finance/reconciliation" className="block">
              <StatCard
                label={t("backoffice.finance.overview.refunds")}
                value={formatRwf(data.pendingRefunds.amountRwf)}
                hint={t("backoffice.finance.overview.refundsHint", { count: data.pendingRefunds.count })}
                hintTone={data.pendingRefunds.count ? "warning" : "muted"}
              />
            </Link>
          </div>
          {data.totals.bookings === 0 ? <EmptyState title={t("backoffice.finance.overview.empty")} /> : null}
          <section className="rounded-card border border-line bg-paper">
            <CardHeader title={t("backoffice.finance.overview.daily")} />
            <CardBody>
              <BarChart
                caption={t("backoffice.finance.overview.daily")}
                format={formatRwfCompact}
                data={data.days.map((d) => ({
                  label: d.date,
                  value: d.grossRwf,
                  display: formatDate(d.date, locale, { day: "numeric", month: "short", year: undefined }),
                }))}
              />
            </CardBody>
          </section>
          <Lines
            title={t("backoffice.finance.overview.byCompany")}
            column={t("backoffice.finance.overview.company")}
            rows={data.companies.map((c) => ({ ...c, key: c.company.id, label: c.company.name }))}
          />
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <Lines
              title={t("backoffice.finance.overview.byChannel")}
              column={t("ops.reports.channel")}
              rows={data.channels.map((c) => ({
                ...c,
                key: c.channel,
                label: t(`ops.reports.channels.${c.channel}`),
              }))}
            />
            <Lines
              title={t("backoffice.finance.overview.byMethod")}
              column={t("ops.reports.method")}
              rows={data.methods.map((m) => ({
                ...m,
                key: m.method,
                label: t(`ops.reports.methods.${m.method}`),
              }))}
            />
          </div>
        </>
      )}
    </div>
  );
}

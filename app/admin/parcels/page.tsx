"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { ParcelList } from "@/components/parcels/parcel-list";
import { ParcelLookup } from "@/components/parcels/parcel-lookup";
import { RatesEditor } from "@/components/parcels/rates-editor";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch, downloadFile } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { printReport } from "@/lib/print-report";
import { formatRwf } from "@/shared/money";
import { addDays, kigaliDate } from "@/shared/time";
import type { ParcelOverviewDTO } from "@/shared/types";

// FIKA Super Admin parcel console (SRS 6.3.3 C): system-wide throughput and value, FIKA's
// commission per agency, the unclaimed parcels of every agency (6.2.2 C), the health of the desks'
// offline sync, lookup with digital resend (6.3.2), guide price overrides and the export.

export default function AdminParcelsPage() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [ratesFor, setRatesFor] = useState<string | null>(null);
  const overview = useQuery({
    queryKey: ["parcels", "overview", from, to],
    queryFn: () => apiFetch<ParcelOverviewDTO>("/admin/parcels/overview", { query: { from, to } }),
    refetchInterval: 60_000,
  });
  const exportCsv = useMutation({
    mutationFn: () =>
      downloadFile("/admin/parcels/export", `fika-parcels-all-${from}-to-${to}.csv`, { from, to }),
    onError: (err) => toastError(err, t),
  });
  const o = overview.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("parcels.admin.title")}
        actions={
          <>
            <Input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="w-40"
              aria-label={t("common.from")}
            />
            <Input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => setTo(e.target.value)}
              className="w-40"
              aria-label={t("common.to")}
            />
            <Button variant="outline" onClick={() => exportCsv.mutate()} loading={exportCsv.isPending}>
              <Download aria-hidden />
              {t("parcels.report.export")}
            </Button>
            <Button variant="ghost" className="print-hide" disabled={!overview.data} onClick={printReport}>
              <FileText aria-hidden />
              {t("ops.reports.pdf")}
            </Button>
          </>
        }
      />
      {overview.isLoading ? <PageLoader /> : null}
      {overview.isError ? <Alert tone="error" title={errorMessage(overview.error, t)} /> : null}
      {o ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard highlight label={t("parcels.admin.gmv")} value={formatRwf(o.totals.grossRwf)} />
            <StatCard label={t("parcels.admin.commission")} value={formatRwf(o.totals.commissionRwf)} />
            <StatCard
              label={t("parcels.admin.throughput")}
              value={o.totals.parcels}
              hint={`${t("parcels.report.delivered")}: ${o.totals.delivered}`}
            />
            <StatCard label={t("parcels.admin.agencies")} value={o.totals.agencies} />
          </div>
          <TableCard>
            <CardHeader title={t("parcels.admin.perAgency")} className="pb-3" />
            <Table>
              <thead>
                <Tr>
                  <Th>{t("parcels.admin.agency")}</Th>
                  <Th className="text-right">{t("parcels.report.parcels")}</Th>
                  <Th className="text-right">{t("parcels.report.cash")}</Th>
                  <Th className="text-right">{t("parcels.report.momo")}</Th>
                  <Th className="text-right">{t("parcels.admin.gmv")}</Th>
                  <Th className="text-right">{t("parcels.admin.commission")}</Th>
                  <Th className="text-right">{t("parcels.admin.unclaimed")}</Th>
                  <Th className="text-right">{t("parcels.admin.disputed")}</Th>
                  <Th />
                </Tr>
              </thead>
              <tbody>
                {o.agencies.map((a) => (
                  <Tr key={a.company.id}>
                    <Td className="whitespace-nowrap font-medium">{a.company.name}</Td>
                    <Td className="text-right tabular">{a.parcels}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatRwf(a.cashRwf)}</Td>
                    <Td className="text-right tabular">{formatRwf(a.momoRwf)}</Td>
                    <Td className="text-right tabular">{formatRwf(a.grossRwf)}</Td>
                    <Td className="text-right tabular font-semibold">{formatRwf(a.commissionRwf)}</Td>
                    <Td className="text-right tabular">{a.unclaimed}</Td>
                    <Td className="text-right tabular">{a.disputed}</Td>
                    <Td className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setRatesFor(ratesFor === a.company.id ? null : a.company.id)}
                      >
                        {t("parcels.report.rates")}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
          {ratesFor ? <RatesEditor path={`/admin/companies/${ratesFor}/parcel-rates`} /> : null}
          <Card>
            <CardHeader title={t("parcels.unclaimed")} />
            <ParcelList parcels={o.unclaimed} empty={t("parcels.report.noExceptions")} />
          </Card>
          <Card>
            <CardHeader title={t("parcels.admin.sync")} />
            <CardBody className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <StatCard label={t("parcels.admin.batches")} value={o.sync.batches} />
                <StatCard label={t("parcels.report.parcels")} value={o.sync.parcels} />
                <StatCard label={t("parcels.admin.conflicts")} value={o.sync.conflicts} hintTone="warning" />
                <StatCard label={t("parcels.admin.rejected")} value={o.sync.rejected} hintTone="error" />
              </div>
              {o.sync.recent.length ? (
                <Table>
                  <tbody>
                    {o.sync.recent.map((b) => (
                      <Tr key={`${b.at}-${b.agent}`}>
                        <Td className="tabular text-muted">{formatDateTime(b.at, locale)}</Td>
                        <Td>{b.company}</Td>
                        <Td>{b.agent}</Td>
                        <Td className="text-right tabular">
                          {b.parcels} / {b.handovers}
                        </Td>
                        <Td className="text-right tabular">{b.conflicts}</Td>
                        <Td className="text-right tabular">{b.rejected}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <EmptyState title={t("parcels.admin.noSync")} className="py-6" />
              )}
            </CardBody>
          </Card>
        </>
      ) : null}
      <Card>
        <CardHeader title={t("parcels.admin.lookup")} />
        <CardBody>
          <ParcelLookup mode="admin" />
        </CardBody>
      </Card>
    </div>
  );
}

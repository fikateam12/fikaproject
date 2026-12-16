"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { HandoverPanel } from "@/components/parcels/handover-panel";
import { type LoggedParcel, ParcelForm } from "@/components/parcels/parcel-form";
import { ParcelList } from "@/components/parcels/parcel-list";
import { ParcelLookup } from "@/components/parcels/parcel-lookup";
import { RatesEditor } from "@/components/parcels/rates-editor";
import { printableOfReceipt, ReceiptPanel } from "@/components/parcels/receipt-panel";
import { PrintArea, type PrintableParcel, type PrintJob } from "@/components/station/print";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { BarChart } from "@/components/ui/charts";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, toastError } from "@/lib/errors";
import { chartLabel, formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { printReport } from "@/lib/print-report";
import { formatRwf } from "@/shared/money";
import { addDays, kigaliDate } from "@/shared/time";
import type { ParcelRateDTO, ParcelReportDTO } from "@/shared/types";

// Agency owner's parcel dashboard (SRS 6.3.3 B): freight earnings by period, payment type and
// branch, agent accountability with the receipt reissues, the dispute and unclaimed queue, and the
// CSV export. The owner has the desks' rights too (6.3.2): log, hand over, look up, set guide prices.

type Tab = "overview" | "log" | "pickup" | "search" | "rates";

function Overview() {
  const { t, locale } = useI18n();
  const today = kigaliDate();
  const [period, setPeriod] = useState<"day" | "week" | "month">("day");
  const [from, setFrom] = useState(addDays(today, -13));
  const [to, setTo] = useState(today);
  const report = useQuery({
    queryKey: ["parcels", "report", from, to, period],
    queryFn: () => apiFetch<ParcelReportDTO>("/operator/parcels/report", { query: { from, to, period } }),
  });
  const exportCsv = useMutation({
    mutationFn: () =>
      downloadFile("/operator/parcels/export", `fika-parcels-${from}-to-${to}.csv`, { from, to }),
    onError: (err) => toastError(err, t),
  });
  const r = report.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <Segmented
          label={t("parcels.report.earnings")}
          value={period}
          onChange={(p) => {
            setPeriod(p);
            setFrom(addDays(today, p === "day" ? -13 : p === "week" ? -83 : -364));
          }}
          options={(["day", "week", "month"] as const).map((p) => ({
            value: p,
            label: t(`parcels.report.period.${p}`),
          }))}
        />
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
        <Button variant="ghost" className="print-hide" disabled={!r} onClick={printReport}>
          <FileText aria-hidden />
          {t("ops.reports.pdf")}
        </Button>
      </div>
      {report.isLoading ? <PageLoader /> : null}
      {report.isError ? <Alert tone="error" title={errorMessage(report.error, t)} /> : null}
      {r ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard highlight label={t("parcels.report.gross")} value={formatRwf(r.totals.grossRwf)} />
            <StatCard label={t("parcels.report.cash")} value={formatRwf(r.totals.cashRwf)} />
            <StatCard label={t("parcels.report.momo")} value={formatRwf(r.totals.momoRwf)} />
            <StatCard label={t("parcels.report.parcels")} value={r.totals.parcels} />
            <StatCard label={t("parcels.report.delivered")} value={r.totals.delivered} />
          </div>
          <Card>
            <CardHeader title={t("parcels.report.earnings")} />
            <CardBody>
              <BarChart
                caption={t("parcels.report.earnings")}
                format={formatRwf}
                data={r.series.map((s) => ({
                  label: s.period,
                  display: chartLabel(s.period, locale),
                  value: s.grossRwf,
                }))}
              />
            </CardBody>
          </Card>
          <TableCard>
            <CardHeader title={t("parcels.report.branches")} className="pb-3" />
            <Table>
              <thead>
                <Tr>
                  <Th>{t("parcels.report.branch")}</Th>
                  <Th className="text-right">{t("parcels.report.parcels")}</Th>
                  <Th className="text-right">{t("parcels.report.cash")}</Th>
                  <Th className="text-right">{t("parcels.report.momo")}</Th>
                  <Th className="text-right">{t("parcels.report.gross")}</Th>
                  <Th className="text-right">{t("parcels.report.received")}</Th>
                  <Th className="text-right">{t("parcels.report.delivered")}</Th>
                </Tr>
              </thead>
              <tbody>
                {r.branches.map((b) => (
                  <Tr key={b.station.id}>
                    <Td className="font-medium">{b.station.name}</Td>
                    <Td className="text-right tabular">{b.parcels}</Td>
                    <Td className="text-right tabular">{formatRwf(b.cashRwf)}</Td>
                    <Td className="text-right tabular">{formatRwf(b.momoRwf)}</Td>
                    <Td className="text-right tabular font-semibold">{formatRwf(b.grossRwf)}</Td>
                    <Td className="text-right tabular">{b.received}</Td>
                    <Td className="text-right tabular">{b.delivered}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
          <TableCard>
            <CardHeader title={t("parcels.report.agents")} className="pb-3" />
            <Table>
              <thead>
                <Tr>
                  <Th>{t("parcels.report.agent")}</Th>
                  <Th className="text-right">{t("parcels.report.parcels")}</Th>
                  <Th className="text-right">{t("parcels.report.cash")}</Th>
                  <Th className="text-right">{t("parcels.report.momo")}</Th>
                  <Th className="text-right">{t("parcels.report.handovers")}</Th>
                  <Th className="text-right">{t("parcels.report.reprints")}</Th>
                </Tr>
              </thead>
              <tbody>
                {r.agents.map((a) => (
                  <Tr key={a.agent.id}>
                    <Td className="font-medium">{a.agent.name}</Td>
                    <Td className="text-right tabular">{a.parcels}</Td>
                    <Td className="text-right tabular">{formatRwf(a.cashRwf)}</Td>
                    <Td className="text-right tabular">{formatRwf(a.momoRwf)}</Td>
                    <Td className="text-right tabular">{a.handovers}</Td>
                    <Td className="text-right tabular">{a.reprints}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
          <Card>
            <CardHeader title={t("parcels.report.exceptions")} />
            <ParcelList parcels={r.exceptions} empty={t("parcels.report.noExceptions")} />
          </Card>
          {r.reprints.length ? (
            <TableCard>
              <CardHeader title={t("parcels.report.reissues")} className="pb-3" />
              <Table>
                <tbody>
                  {r.reprints.map((x) => (
                    <Tr key={`${x.parcelCode}-${x.at}`}>
                      <Td className="tabular text-muted">{formatDateTime(x.at, locale)}</Td>
                      <Td className="font-mono">{x.parcelCode}</Td>
                      <Td>{t(`parcels.search.events.${x.action}`)}</Td>
                      <Td>{x.agent}</Td>
                      <Td className="text-muted">{x.station ?? ""}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export default function OperatorParcelsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const branch = user?.role === "branch_manager" ? (user.station?.id ?? null) : null;
  const editsRates = !!user?.scopes.includes("timetables.manage");
  const [tab, setTab] = useState<Tab>("overview");
  const [job, setJob] = useState<PrintJob | null>(null);
  const [logged, setLogged] = useState<LoggedParcel | null>(null);
  const rates = useQuery({
    queryKey: ["parcels", "rates", "/operator/parcels/rates"],
    queryFn: () => apiFetch<ParcelRateDTO[]>("/operator/parcels/rates"),
  });
  const print = (parcel: PrintableParcel) => setJob({ kind: "parcel", parcel, id: Date.now() });

  return (
    <div className="space-y-6">
      <PageHeader title={t("parcels.report.title")} />
      <Segmented
        label={t("parcels.report.title")}
        value={tab}
        onChange={setTab}
        options={(["overview", "log", "pickup", "search", "rates"] as const)
          .filter((v) => v !== "rates" || editsRates)
          .map((v) => ({
            value: v,
            label: t(`parcels.report.tabs.${v}`),
          }))}
      />
      {tab === "overview" ? <Overview /> : null}
      {tab === "log" ? (
        logged?.kind === "online" ? (
          <ReceiptPanel
            printable={printableOfReceipt(logged.receipt)}
            receipt={logged.receipt}
            onPrint={() => print(printableOfReceipt(logged.receipt))}
            onAnother={() => setLogged(null)}
          />
        ) : (
          <ParcelForm
            stationId={branch}
            rates={rates.data ?? []}
            onLogged={(result) => {
              setLogged(result);
              if (result.kind === "online") print(printableOfReceipt(result.receipt));
            }}
          />
        )
      ) : null}
      {tab === "pickup" ? <HandoverPanel offlineCapable={false} /> : null}
      {tab === "search" ? <ParcelLookup mode="owner" onPrint={print} /> : null}
      {tab === "rates" && editsRates ? <RatesEditor path="/operator/parcels/rates" /> : null}
      <PrintArea job={job} />
    </div>
  );
}

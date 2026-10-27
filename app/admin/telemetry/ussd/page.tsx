"use client";

import { useQuery } from "@tanstack/react-query";
import {
  TELEMETRY_REFRESH_MS,
  TelemetryTabs,
  useBucketLabel,
  usePeriod,
} from "@/components/portal/telemetry-tabs";
import { CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { BarChart, HBars } from "@/components/ui/charts";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { UssdTelemetryDTO } from "@/shared/types";

// USSD session telemetry (SRS 2.1; SRS 8.1 allows 1.5 s per answer).

export default function UssdTelemetryPage() {
  const { t, locale } = useI18n();
  const { hours, picker } = usePeriod();
  const label = useBucketLabel();
  const data = useQuery({
    queryKey: ["admin", "telemetry", "ussd", hours],
    queryFn: () => apiFetch<UssdTelemetryDTO>("/admin/telemetry/ussd", { query: { hours } }),
    refetchInterval: TELEMETRY_REFRESH_MS,
  });
  const d = data.data;
  const outcomeName = (o: string) => t(`backoffice.telemetry.ussd.outcomeNames.${o}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.telemetry.ussd.title")}
        subtitle={t("backoffice.telemetry.ussd.subtitle")}
        actions={picker}
      />
      <TelemetryTabs />
      {data.isLoading ? (
        <PageLoader />
      ) : !d ? (
        <Alert tone="error" title={errorMessage(data.error, t)} />
      ) : !d.totals.sessions ? (
        <EmptyState title={t("backoffice.telemetry.ussd.empty")} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard label={t("backoffice.telemetry.ussd.sessions")} value={d.totals.sessions} highlight />
            <StatCard label={t("backoffice.telemetry.ussd.booked")} value={d.totals.paymentRequested} />
            <StatCard
              label={t("backoffice.telemetry.ussd.completion")}
              value={d.totals.completionRate === null ? "—" : `${Math.round(d.totals.completionRate * 100)}%`}
            />
            <StatCard label={t("backoffice.telemetry.ussd.avgSteps")} value={d.totals.avgRequests} />
            <StatCard label={t("backoffice.telemetry.ussd.slowest")} value={`${d.totals.p95SlowestMs} ms`} />
            <StatCard
              label={t("backoffice.telemetry.ussd.overLimit")}
              value={d.totals.overLimit}
              hintTone={d.totals.overLimit ? "error" : "muted"}
            />
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section className="rounded-card border border-line bg-paper">
              <CardHeader title={t("backoffice.telemetry.ussd.perBucket")} />
              <CardBody>
                <BarChart
                  caption={t("backoffice.telemetry.ussd.perBucket")}
                  format={String}
                  data={d.series.map((s) => ({
                    label: s.at,
                    value: s.sessions,
                    display: label(s.at, d.bucket),
                  }))}
                />
              </CardBody>
            </section>
            <section className="rounded-card border border-line bg-paper">
              <CardHeader title={t("backoffice.telemetry.ussd.outcomes")} />
              <CardBody>
                <HBars
                  rows={d.outcomes.map((o) => ({ label: outcomeName(o.outcome), value: o.sessions }))}
                  format={String}
                />
              </CardBody>
            </section>
          </div>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("backoffice.telemetry.ussd.recent")}</h2>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("backoffice.telemetry.ussd.started")}</Th>
                    <Th>{t("common.phone")}</Th>
                    <Th>{t("backoffice.telemetry.ussd.language")}</Th>
                    <Th className="text-right">{t("backoffice.telemetry.ussd.steps")}</Th>
                    <Th>{t("backoffice.telemetry.ussd.outcome")}</Th>
                    <Th className="text-right">{t("backoffice.telemetry.ussd.slowestAnswer")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((s) => (
                    <Tr key={s.id}>
                      <Td className="whitespace-nowrap text-sm">{formatDateTime(s.startedAt, locale)}</Td>
                      <Td className="tabular">{s.phone}</Td>
                      <Td className="uppercase">{s.language}</Td>
                      <Td className="text-right tabular">{s.requests}</Td>
                      <Td>
                        {outcomeName(s.outcome ?? "open")}
                        {s.bookingReference ? (
                          <span className="ml-2 font-mono text-xs text-muted">{s.bookingReference}</span>
                        ) : null}
                      </Td>
                      <Td className="text-right tabular">
                        {s.slowestMs > 1500 ? (
                          <Badge tone="error">{s.slowestMs} ms</Badge>
                        ) : (
                          `${s.slowestMs} ms`
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          </section>
        </>
      )}
    </div>
  );
}

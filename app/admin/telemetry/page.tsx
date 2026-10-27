"use client";

import { useQuery } from "@tanstack/react-query";
import {
  TELEMETRY_REFRESH_MS,
  TelemetryTabs,
  useBucketLabel,
  usePeriod,
} from "@/components/portal/telemetry-tabs";
import { CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { BarChart } from "@/components/ui/charts";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ApiTelemetryDTO } from "@/shared/types";

// API monitoring (SRS 2.1 "Real-time API monitoring").

const ms = (value: number) => `${value} ms`;

export default function ApiTelemetryPage() {
  const { t, locale } = useI18n();
  const { hours, picker } = usePeriod("h1");
  const label = useBucketLabel();
  const data = useQuery({
    queryKey: ["admin", "telemetry", "api", hours],
    queryFn: () => apiFetch<ApiTelemetryDTO>("/admin/telemetry/api", { query: { hours } }),
    refetchInterval: TELEMETRY_REFRESH_MS,
  });
  const d = data.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.telemetry.api.title")}
        subtitle={t("backoffice.telemetry.api.subtitle")}
        actions={picker}
      />
      <TelemetryTabs />
      {data.isLoading ? (
        <PageLoader />
      ) : !d ? (
        <Alert tone="error" title={errorMessage(data.error, t)} />
      ) : !d.totals.requests ? (
        <EmptyState title={t("backoffice.telemetry.api.empty")} />
      ) : (
        <>
          <p className="text-sm text-muted">{t("backoffice.telemetry.live")}</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label={t("backoffice.telemetry.api.requests")} value={d.totals.requests} highlight />
            <StatCard
              label={t("backoffice.telemetry.api.serverErrors")}
              value={d.totals.serverErrors}
              hintTone={d.totals.serverErrors ? "error" : "muted"}
              hint={
                d.totals.serverErrors
                  ? `${((d.totals.serverErrors / d.totals.requests) * 100).toFixed(2)}%`
                  : undefined
              }
            />
            <StatCard label={t("backoffice.telemetry.api.clientErrors")} value={d.totals.clientErrors} />
            <StatCard label={t("backoffice.telemetry.api.avg")} value={ms(d.totals.avgMs)} />
            <StatCard label={t("backoffice.telemetry.api.p95")} value={ms(d.totals.p95Ms)} />
          </div>
          <section className="rounded-card border border-line bg-paper">
            <CardHeader title={t("backoffice.telemetry.api.perBucket")} />
            <CardBody>
              <BarChart
                caption={t("backoffice.telemetry.api.perBucket")}
                format={String}
                data={d.series.map((s) => ({
                  label: s.at,
                  value: s.requests,
                  display: label(s.at, d.bucket),
                }))}
              />
            </CardBody>
          </section>
          <TableCard>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.telemetry.api.endpoint")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.api.requests")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.api.serverErrors")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.api.clientErrors")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.api.avg")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.api.p95")}</Th>
                </tr>
              </thead>
              <tbody>
                {d.routes.map((r) => (
                  <Tr key={`${r.method} ${r.path}`}>
                    <Td className="font-mono text-sm">
                      <Badge className="mr-2">{r.method}</Badge>
                      {r.path}
                    </Td>
                    <Td className="text-right tabular">{r.requests}</Td>
                    <Td
                      className={
                        r.serverErrors
                          ? "text-right font-semibold text-error-ink tabular"
                          : "text-right tabular"
                      }
                    >
                      {r.serverErrors}
                    </Td>
                    <Td className="text-right tabular">{r.clientErrors}</Td>
                    <Td className="text-right tabular">{ms(r.avgMs)}</Td>
                    <Td className="text-right tabular">{ms(r.p95Ms)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("backoffice.telemetry.api.errors")}</h2>
            {d.recentErrors.length ? (
              <TableCard>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t("common.time")}</Th>
                      <Th>{t("backoffice.telemetry.api.endpoint")}</Th>
                      <Th>{t("backoffice.telemetry.api.status")}</Th>
                      <Th className="text-right">{t("backoffice.telemetry.api.avg")}</Th>
                      <Th>{t("backoffice.telemetry.api.requestId")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.recentErrors.map((e) => (
                      <Tr key={`${e.at}-${e.requestId}`}>
                        <Td className="whitespace-nowrap text-sm">{formatDateTime(e.at, locale)}</Td>
                        <Td className="font-mono text-sm">
                          {e.method} {e.path}
                        </Td>
                        <Td>
                          <Badge tone="error">{e.status}</Badge>
                        </Td>
                        <Td className="text-right tabular">{ms(e.ms)}</Td>
                        <Td className="font-mono text-xs">{e.requestId ?? "—"}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableCard>
            ) : (
              <EmptyState title={t("backoffice.telemetry.api.noErrors")} />
            )}
          </section>
        </>
      )}
    </div>
  );
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pager } from "@/components/portal/pager";
import { TELEMETRY_REFRESH_MS, TelemetryTabs, usePeriod } from "@/components/portal/telemetry-tabs";
import { PageHeader, StatCard } from "@/components/ui/card";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { Paginated, SmsLogEntryDTO, SmsTelemetryDTO } from "@/shared/types";

// SMS delivery logs (SRS 2.1, 7.2). The texts are never shown: they may hold sign-in codes.

const PAGE_SIZE = 25;
const STATUSES = ["queued", "sent", "delivered", "undeliverable", "failed"] as const;
const TONES = {
  queued: "neutral",
  sent: "info",
  delivered: "success",
  undeliverable: "error",
  failed: "error",
} as const;

export default function SmsTelemetryPage() {
  const { t, locale } = useI18n();
  const { hours, picker } = usePeriod();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const stats = useQuery({
    queryKey: ["admin", "telemetry", "sms", hours],
    queryFn: () => apiFetch<SmsTelemetryDTO>("/admin/telemetry/sms", { query: { hours } }),
    refetchInterval: TELEMETRY_REFRESH_MS,
  });
  const log = useQuery({
    queryKey: ["admin", "telemetry", "sms", "log", status, page],
    queryFn: () =>
      apiFetch<Paginated<SmsLogEntryDTO>>("/admin/telemetry/sms/messages", {
        query: { status: status || undefined, page, pageSize: PAGE_SIZE },
      }),
    refetchInterval: TELEMETRY_REFRESH_MS,
    placeholderData: (previous) => previous,
  });
  const s = stats.data;
  const statusName = (value: string) => t(`backoffice.telemetry.sms.statuses.${value}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.telemetry.sms.title")}
        subtitle={t("backoffice.telemetry.sms.subtitle")}
        actions={picker}
      />
      <TelemetryTabs />
      {stats.isLoading ? (
        <PageLoader />
      ) : !s ? (
        <Alert tone="error" title={errorMessage(stats.error, t)} />
      ) : !s.byStatus.length ? (
        <EmptyState title={t("backoffice.telemetry.sms.empty")} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard
              label={t("backoffice.telemetry.sms.deliveryRate")}
              value={s.deliveryRate === null ? "—" : `${Math.round(s.deliveryRate * 100)}%`}
              highlight
            />
            {STATUSES.map((st) => (
              <StatCard
                key={st}
                label={statusName(st)}
                value={s.byStatus.find((b) => b.status === st)?.messages ?? 0}
              />
            ))}
          </div>
          <TableCard>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.telemetry.sms.purpose")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.sms.messages")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.sms.delivered")}</Th>
                  <Th className="text-right">{t("backoffice.telemetry.sms.failed")}</Th>
                </tr>
              </thead>
              <tbody>
                {s.byPurpose.map((p) => (
                  <Tr key={p.purpose}>
                    <Td className="font-medium">{p.purpose}</Td>
                    <Td className="text-right tabular">{p.messages}</Td>
                    <Td className="text-right tabular">{p.delivered}</Td>
                    <Td
                      className={
                        p.failed ? "text-right font-semibold text-error-ink tabular" : "text-right tabular"
                      }
                    >
                      {p.failed}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
        </>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("backoffice.telemetry.sms.log")}</h2>
          <Select
            aria-label={t("common.status")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-48"
          >
            <option value="">{t("backoffice.telemetry.sms.allStatuses")}</option>
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {statusName(st)}
              </option>
            ))}
          </Select>
        </div>
        {log.data?.items.length ? (
          <>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("common.time")}</Th>
                    <Th>{t("common.phone")}</Th>
                    <Th>{t("backoffice.telemetry.sms.purpose")}</Th>
                    <Th>{t("common.status")}</Th>
                    <Th className="text-right">{t("backoffice.telemetry.sms.attempts")}</Th>
                    <Th>{t("backoffice.telemetry.sms.lastError")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {log.data.items.map((m) => (
                    <Tr key={m.id}>
                      <Td className="whitespace-nowrap text-sm">{formatDateTime(m.createdAt, locale)}</Td>
                      <Td className="tabular">{m.phone}</Td>
                      <Td>
                        {m.purpose}
                        {m.bookingReference ? (
                          <span className="ml-2 font-mono text-xs text-muted">{m.bookingReference}</span>
                        ) : null}
                      </Td>
                      <Td>
                        <Badge tone={TONES[m.status as keyof typeof TONES] ?? "neutral"}>
                          {statusName(m.status)}
                        </Badge>
                      </Td>
                      <Td className="text-right tabular">{m.attempts}</Td>
                      <Td className="max-w-xs truncate text-sm text-muted">{m.lastError ?? ""}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
            <Pager page={page} pageSize={PAGE_SIZE} total={log.data.total} onPage={setPage} />
          </>
        ) : log.isLoading ? null : (
          <EmptyState title={t("backoffice.telemetry.sms.empty")} />
        )}
      </section>
    </div>
  );
}

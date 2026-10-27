"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AgentTabs } from "@/components/portal/agent-tabs";
import { StatusBadge } from "@/components/status";
import { PageHeader } from "@/components/ui/card";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import { kigaliDate } from "@/shared/time";
import type { AgentLeaderboardDTO } from "@/shared/types";

// Field agent leaderboard and acquisition per bus park (SRS 2.1 "Field Agent Network Management").

const percent = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);

export default function AgentPerformancePage() {
  const t = useT();
  const thisMonth = kigaliDate().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const board = useQuery({
    queryKey: ["admin", "agents", "leaderboard", month],
    queryFn: () => apiFetch<AgentLeaderboardDTO>("/admin/agents/leaderboard", { query: { month } }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.agents.performance.title")}
        subtitle={t("backoffice.agents.performance.subtitle")}
        actions={
          <Field label={t("backoffice.agents.performance.month")}>
            {(p) => (
              <Input
                {...p}
                type="month"
                max={thisMonth}
                value={month}
                onChange={(e) => setMonth(e.target.value || thisMonth)}
              />
            )}
          </Field>
        }
      />
      <AgentTabs />
      {board.isLoading ? (
        <PageLoader />
      ) : !board.data ? (
        <Alert tone="error" title={errorMessage(board.error, t)} />
      ) : !board.data.agents.length ? (
        <EmptyState title={t("backoffice.agents.performance.empty")} />
      ) : (
        <>
          <TableCard>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.agents.performance.rank")}</Th>
                  <Th>{t("backoffice.agents.columns.agent")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.bookings")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.value")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.registrations")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.rate")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.hours")}</Th>
                  <Th className="text-right">{t("backoffice.agents.performance.earned")}</Th>
                </tr>
              </thead>
              <tbody>
                {board.data.agents.map((row) => (
                  <Tr key={row.agent.id}>
                    <Td className="font-semibold tabular">{row.rank}</Td>
                    <Td>
                      <p className="font-medium">
                        {row.agent.name}
                        {row.agent.active ? null : (
                          <StatusBadge kind="account" status="inactive" className="ml-2" />
                        )}
                      </p>
                      <p className="text-sm text-muted">
                        <span className="font-mono">{row.agent.code}</span>
                        {row.agent.homeStation ? ` · ${row.agent.homeStation.name}` : ""}
                      </p>
                    </Td>
                    <Td className="text-right font-semibold tabular">{row.bookings}</Td>
                    <Td className="text-right tabular">{formatRwf(row.valueRwf)}</Td>
                    <Td className="text-right tabular">{row.registrations}</Td>
                    <Td className="text-right tabular">
                      {percent(row.conversionRate)}
                      <span className="block text-xs text-muted">
                        {row.conversions}/{row.registrations}
                      </span>
                    </Td>
                    <Td className="text-right tabular">{row.activeHours}</Td>
                    <Td className="text-right tabular">{formatRwf(row.earnedRwf)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("backoffice.agents.performance.busParks")}</h2>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("backoffice.agents.performance.busPark")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.agents")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.registrations")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.conversions")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.rate")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.bookings")}</Th>
                    <Th className="text-right">{t("backoffice.agents.performance.value")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.busParks.map((park) => (
                    <Tr key={park.station?.id ?? "none"}>
                      <Td className="font-medium">
                        {park.station?.name ?? t("backoffice.agents.performance.noBusPark")}
                      </Td>
                      <Td className="text-right tabular">{park.agents}</Td>
                      <Td className="text-right tabular">{park.registrations}</Td>
                      <Td className="text-right tabular">{park.conversions}</Td>
                      <Td className="text-right tabular">{percent(park.conversionRate)}</Td>
                      <Td className="text-right tabular">{park.bookings}</Td>
                      <Td className="text-right tabular">{formatRwf(park.valueRwf)}</Td>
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

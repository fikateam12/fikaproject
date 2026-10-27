"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/ui/card";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import { kigaliDate } from "@/shared/time";
import type { GlobalCashDTO } from "@/shared/types";

// Desk cash of every bus company on a day (SRS 2.1 "global ... reconciliation").

const signed = (amount: number) => (amount > 0 ? `+${formatRwf(amount)}` : formatRwf(amount));

export default function AdminCashPage() {
  const t = useT();
  const today = kigaliDate();
  const [date, setDate] = useState(today);
  const cash = useQuery({
    queryKey: ["admin", "cash", date],
    queryFn: () => apiFetch<GlobalCashDTO>("/admin/cash", { query: { date } }),
    refetchInterval: 60_000,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("cashViews.title")}
        subtitle={t("cashViews.adminSubtitle")}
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
      ) : cash.data.companies.length ? (
        <TableCard>
          <Table>
            <thead>
              <tr>
                <Th>{t("cashViews.columns.company")}</Th>
                <Th className="text-right">{t("cashViews.columns.sales")}</Th>
                <Th className="text-right">{t("cashViews.columns.refunds")}</Th>
                <Th className="text-right">{t("cashViews.columns.desks")}</Th>
                <Th className="text-right">{t("cashViews.columns.difference")}</Th>
              </tr>
            </thead>
            <tbody>
              {cash.data.companies.map((row) => (
                <Tr key={row.company.id}>
                  <Td className="font-medium">{row.company.name}</Td>
                  <Td className="text-right tabular">{formatRwf(row.salesRwf)}</Td>
                  <Td className="text-right tabular">{formatRwf(row.refundsRwf)}</Td>
                  <Td className="text-right tabular">
                    {row.desksClosed}/{row.desks}
                    {row.desksClosed < row.desks ? (
                      <Badge tone="warning" className="ml-2">
                        {t("cashViews.open")}
                      </Badge>
                    ) : null}
                  </Td>
                  <Td
                    className={
                      row.differenceRwf < 0
                        ? "text-right font-semibold text-error-ink tabular"
                        : "text-right tabular"
                    }
                  >
                    {signed(row.differenceRwf)}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableCard>
      ) : (
        <EmptyState title={t("cashViews.empty")} />
      )}
    </div>
  );
}

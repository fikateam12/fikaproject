"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FinanceTabs } from "@/components/portal/finance-tabs";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { PartnerBalanceDTO, PayoutDTO, PayoutsDTO } from "@/shared/types";

// Payouts to bus companies (SRS 2.1 "partner payout settlements"): Mobile Money FIKA collected for
// each company, less FIKA's commission on every ticket, cash ones included.

function PayoutDialog({ balance, onClose }: { balance: PartnerBalanceDTO | null; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const record = useMutation({
    mutationFn: () =>
      apiFetch<PayoutDTO>("/admin/finance/payouts", {
        method: "POST",
        body: {
          companyId: balance?.company.id,
          expectedNetRwf: balance?.netRwf,
          reference: reference.trim(),
          note: note.trim() || null,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "finance"] });
      toast.success(t("backoffice.finance.payouts.recorded"));
      setReference("");
      setNote("");
      onClose();
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: ["admin", "finance", "payouts"] }),
  });
  const owed = (balance?.netRwf ?? 0) < 0;
  return (
    <Dialog
      open={balance !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("backoffice.finance.payouts.recordTitle", { company: balance?.company.name ?? "" })}
      description={t(
        owed ? "backoffice.finance.payouts.recordBodyOwed" : "backoffice.finance.payouts.recordBody",
        {
          amount: formatRwf(Math.abs(balance?.netRwf ?? 0)),
          count: balance?.payments ?? 0,
        },
      )}
      footer={
        <Button
          loading={record.isPending}
          disabled={reference.trim().length < 3}
          onClick={() => record.mutate()}
        >
          {t("backoffice.finance.payouts.record")}
        </Button>
      }
    >
      <div className="space-y-4">
        {record.error ? <Alert tone="error" title={errorMessage(record.error, t)} /> : null}
        <Field label={t("backoffice.finance.payouts.reference")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.reference")}
              {...p}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("backoffice.finance.payouts.note")} optional={t("common.optional")}>
          {(p) => (
            <Textarea
              placeholder={t("placeholders.note")}
              {...p}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

export default function PayoutsPage() {
  const { t, locale } = useI18n();
  const [paying, setPaying] = useState<PartnerBalanceDTO | null>(null);
  const data = useQuery({
    queryKey: ["admin", "finance", "payouts"],
    queryFn: () => apiFetch<PayoutsDTO>("/admin/finance/payouts"),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.finance.payouts.title")}
        subtitle={t("backoffice.finance.payouts.subtitle")}
      />
      <FinanceTabs />
      {data.isLoading ? (
        <PageLoader />
      ) : !data.data ? (
        <Alert tone="error" title={errorMessage(data.error, t)} />
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("backoffice.finance.payouts.balances")}</h2>
            {data.data.balances.length ? (
              <TableCard>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t("backoffice.finance.overview.company")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.payments")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.momo")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.momoFees")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.cashFees")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.net")}</Th>
                      <Th>
                        <span className="sr-only">{t("common.actions")}</span>
                      </Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.data.balances.map((b) => (
                      <Tr key={b.company.id}>
                        <Td>
                          <p className="font-medium">{b.company.name}</p>
                          <p className="text-xs text-muted">
                            {t("backoffice.finance.payouts.since")} {formatDate(b.since, locale)}
                          </p>
                        </Td>
                        <Td className="text-right tabular">{b.payments}</Td>
                        <Td className="text-right tabular">{formatRwf(b.momoRwf)}</Td>
                        <Td className="text-right tabular">{formatRwf(b.momoFeesRwf)}</Td>
                        <Td className="text-right tabular">{formatRwf(b.cashFeesRwf)}</Td>
                        <Td className="text-right font-semibold tabular">
                          {formatRwf(Math.abs(b.netRwf))}
                          {b.netRwf < 0 ? (
                            <Badge tone="warning" className="ml-2">
                              {t("backoffice.finance.payouts.owes")}
                            </Badge>
                          ) : null}
                        </Td>
                        <Td className="text-right">
                          <Button size="sm" onClick={() => setPaying(b)}>
                            {t("backoffice.finance.payouts.record")}
                          </Button>
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableCard>
            ) : (
              <EmptyState title={t("backoffice.finance.payouts.none")} />
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("backoffice.finance.payouts.history")}</h2>
            {data.data.history.length ? (
              <TableCard>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t("backoffice.finance.payouts.paidAt")}</Th>
                      <Th>{t("backoffice.finance.overview.company")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.payments")}</Th>
                      <Th className="text-right">{t("backoffice.finance.payouts.net")}</Th>
                      <Th>{t("backoffice.finance.payouts.reference")}</Th>
                      <Th>{t("backoffice.finance.payouts.paidBy")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.data.history.map((p) => (
                      <Tr key={p.id}>
                        <Td className="whitespace-nowrap text-sm">{formatDateTime(p.paidAt, locale)}</Td>
                        <Td className="font-medium">{p.company.name}</Td>
                        <Td className="text-right tabular">{p.payments}</Td>
                        <Td className="text-right font-semibold tabular">{formatRwf(p.netRwf)}</Td>
                        <Td>
                          <p className="font-mono text-sm">{p.reference}</p>
                          {p.note ? <p className="text-xs text-muted">{p.note}</p> : null}
                        </Td>
                        <Td className="text-sm">{p.paidBy}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableCard>
            ) : (
              <EmptyState title={t("backoffice.finance.payouts.noHistory")} />
            )}
          </section>
        </>
      )}
      <PayoutDialog balance={paying} onClose={() => setPaying(null)} />
    </div>
  );
}

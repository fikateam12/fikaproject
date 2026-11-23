"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FinanceTabs } from "@/components/portal/finance-tabs";
import { Pager } from "@/components/portal/pager";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatPhone, formatRwf } from "@/shared/money";
import type { DiscrepancyDTO, Paginated, RefundDTO } from "@/shared/types";

// Mobile Money reconciliation (SRS 8.2 "Discrepancy Reporting") and refunds of payments that
// arrived after their seat hold (SRS 7.1).

const PAGE_SIZE = 20;
const FINANCE = ["admin", "finance"];

function ResolveDialog({ flag, onClose }: { flag: DiscrepancyDTO | null; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const resolve = useMutation({
    mutationFn: () =>
      apiFetch(`/admin/finance/discrepancies/${flag?.id}/resolve`, {
        method: "POST",
        body: { note: note.trim() },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: FINANCE });
      setNote("");
      onClose();
    },
  });
  return (
    <Dialog
      open={flag !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("backoffice.finance.reconciliation.resolveTitle")}
      description={flag ? t(`backoffice.finance.reconciliation.kinds.${flag.kind}`) : undefined}
      footer={
        <Button
          loading={resolve.isPending}
          disabled={note.trim().length < 3}
          onClick={() => resolve.mutate()}
        >
          {t("backoffice.finance.reconciliation.resolve")}
        </Button>
      }
    >
      <div className="space-y-4">
        {resolve.error ? <Alert tone="error" title={errorMessage(resolve.error, t)} /> : null}
        <Field label={t("backoffice.finance.reconciliation.note")}>
          {(p) => (
            <Textarea
              placeholder={t("placeholders.note")}
              {...p}
              rows={3}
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

function RefundDialog({ refund, onClose }: { refund: RefundDTO | null; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [reference, setReference] = useState("");
  const complete = useMutation({
    mutationFn: () =>
      apiFetch(`/admin/finance/refunds/${refund?.id}/complete`, {
        method: "POST",
        body: { reference: reference.trim() },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: FINANCE });
      toast.success(t("backoffice.finance.reconciliation.refunded"));
      setReference("");
      onClose();
    },
  });
  return (
    <Dialog
      open={refund !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("backoffice.finance.reconciliation.refundTitle", {
        amount: formatRwf(refund?.amountRwf ?? 0),
      })}
      description={refund ? `${formatPhone(refund.phone)} · ${refund.bookingReference}` : undefined}
      footer={
        <Button
          loading={complete.isPending}
          disabled={reference.trim().length < 3}
          onClick={() => complete.mutate()}
        >
          {t("backoffice.finance.reconciliation.markRefunded")}
        </Button>
      }
    >
      <div className="space-y-4">
        {complete.error ? <Alert tone="error" title={errorMessage(complete.error, t)} /> : null}
        <Field label={t("backoffice.finance.reconciliation.reference")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.reference")}
              {...p}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

const details = (d: DiscrepancyDTO) =>
  d.details
    ? Object.entries(d.details)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" · ")
    : "";

export default function ReconciliationPage() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [flagStatus, setFlagStatus] = useState<"open" | "resolved">("open");
  const [flagPage, setFlagPage] = useState(1);
  const [refundStatus, setRefundStatus] = useState<"pending" | "completed">("pending");
  const [refundPage, setRefundPage] = useState(1);
  const [resolving, setResolving] = useState<DiscrepancyDTO | null>(null);
  const [refunding, setRefunding] = useState<RefundDTO | null>(null);

  const flags = useQuery({
    queryKey: [...FINANCE, "discrepancies", flagStatus, flagPage],
    queryFn: () =>
      apiFetch<Paginated<DiscrepancyDTO>>("/admin/finance/discrepancies", {
        query: { status: flagStatus, page: flagPage, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });
  const refunds = useQuery({
    queryKey: [...FINANCE, "refunds", refundStatus, refundPage],
    queryFn: () =>
      apiFetch<Paginated<RefundDTO>>("/admin/finance/refunds", {
        query: { status: refundStatus, page: refundPage, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });
  const run = useMutation({
    mutationFn: () => apiFetch<{ flagged: number }>("/admin/finance/reconcile", { method: "POST" }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: FINANCE });
      toast.success(t("backoffice.finance.reconciliation.ran", { count: result.flagged }));
    },
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.finance.reconciliation.title")}
        subtitle={t("backoffice.finance.reconciliation.subtitle")}
        actions={
          <Button variant="outline" loading={run.isPending} onClick={() => run.mutate()}>
            <RefreshCw aria-hidden />
            {t("backoffice.finance.reconciliation.run")}
          </Button>
        }
      />
      <FinanceTabs />

      <section className="space-y-3">
        <Segmented
          label={t("backoffice.finance.reconciliation.title")}
          value={flagStatus}
          onChange={(v) => {
            setFlagStatus(v);
            setFlagPage(1);
          }}
          options={[
            { value: "open", label: t("backoffice.finance.reconciliation.open") },
            { value: "resolved", label: t("backoffice.finance.reconciliation.resolved") },
          ]}
        />
        {flags.isLoading ? (
          <PageLoader />
        ) : !flags.data?.items.length ? (
          <EmptyState title={t("backoffice.finance.reconciliation.none")} />
        ) : (
          <>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("backoffice.finance.reconciliation.kind")}</Th>
                    <Th>{t("backoffice.finance.reconciliation.booking")}</Th>
                    <Th className="text-right">{t("backoffice.finance.reconciliation.amount")}</Th>
                    <Th>{t("backoffice.finance.reconciliation.detected")}</Th>
                    <Th>
                      <span className="sr-only">{t("common.actions")}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {flags.data.items.map((d) => (
                    <Tr key={d.id}>
                      <Td>
                        <p className="font-medium">
                          {t(`backoffice.finance.reconciliation.kinds.${d.kind}`)}
                        </p>
                        <p className="text-xs text-muted">{details(d)}</p>
                      </Td>
                      <Td>
                        <p className="font-mono text-sm">{d.bookingReference ?? "—"}</p>
                        <p className="text-xs text-muted">
                          {[d.company, d.provider ? t(`ops.reports.methods.${d.provider}`) : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </Td>
                      <Td className="text-right tabular">
                        {d.amountRwf === null ? "—" : formatRwf(d.amountRwf)}
                      </Td>
                      <Td className="whitespace-nowrap text-sm">{formatDateTime(d.detectedAt, locale)}</Td>
                      <Td className="text-right">
                        {d.resolvedAt ? (
                          <div className="text-left text-sm">
                            <p>{d.note}</p>
                            <p className="text-xs text-muted">
                              {t("backoffice.finance.reconciliation.resolvedBy", {
                                name: d.resolvedBy ?? "—",
                                date: formatDateTime(d.resolvedAt, locale),
                              })}
                            </p>
                          </div>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => setResolving(d)}>
                            {t("backoffice.finance.reconciliation.resolve")}
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
            <Pager page={flagPage} pageSize={PAGE_SIZE} total={flags.data.total} onPage={setFlagPage} />
          </>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">{t("backoffice.finance.reconciliation.refunds")}</h2>
          <p className="text-sm text-muted">{t("backoffice.finance.reconciliation.refundsHint")}</p>
        </div>
        <Segmented
          label={t("backoffice.finance.reconciliation.refunds")}
          value={refundStatus}
          onChange={(v) => {
            setRefundStatus(v);
            setRefundPage(1);
          }}
          options={[
            { value: "pending", label: t("backoffice.finance.reconciliation.pending") },
            { value: "completed", label: t("backoffice.finance.reconciliation.completed") },
          ]}
        />
        {refunds.isLoading ? (
          <PageLoader />
        ) : !refunds.data?.items.length ? (
          <EmptyState title={t("backoffice.finance.reconciliation.noRefunds")} />
        ) : (
          <>
            <TableCard>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("backoffice.finance.reconciliation.phone")}</Th>
                    <Th>{t("backoffice.finance.reconciliation.booking")}</Th>
                    <Th className="text-right">{t("backoffice.finance.reconciliation.amount")}</Th>
                    <Th>{t("backoffice.finance.reconciliation.detected")}</Th>
                    <Th>
                      <span className="sr-only">{t("common.actions")}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {refunds.data.items.map((r) => (
                    <Tr key={r.id}>
                      <Td>
                        <p className="font-medium tabular">{formatPhone(r.phone)}</p>
                        <p className="text-xs text-muted">{t(`ops.reports.methods.${r.provider}`)}</p>
                      </Td>
                      <Td className="font-mono text-sm">{r.bookingReference}</Td>
                      <Td className="text-right font-semibold tabular">{formatRwf(r.amountRwf)}</Td>
                      <Td className="whitespace-nowrap text-sm">{formatDateTime(r.createdAt, locale)}</Td>
                      <Td className="text-right">
                        {r.status === "completed" ? (
                          <div className="text-left text-sm">
                            <Badge tone="success">{r.reference}</Badge>
                            <p className="mt-1 text-xs text-muted">
                              {t("backoffice.finance.reconciliation.resolvedBy", {
                                name: r.completedBy ?? "—",
                                date: r.completedAt ? formatDateTime(r.completedAt, locale) : "",
                              })}
                            </p>
                          </div>
                        ) : (
                          <Button size="sm" onClick={() => setRefunding(r)}>
                            {t("backoffice.finance.reconciliation.markRefunded")}
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
            <Pager page={refundPage} pageSize={PAGE_SIZE} total={refunds.data.total} onPage={setRefundPage} />
          </>
        )}
      </section>

      <ResolveDialog flag={resolving} onClose={() => setResolving(null)} />
      <RefundDialog refund={refunding} onClose={() => setRefunding(null)} />
    </div>
  );
}

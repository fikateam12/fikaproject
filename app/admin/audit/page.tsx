"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Pager } from "@/components/portal/pager";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AuditEntryDTO, AuditVerificationDTO, Paginated } from "@/shared/types";

// The audit log (SRS 2.1 "full cryptographic audit logs for every system action", SRS 8.2): every
// entry is hash-chained to the one before it, and the chain can be verified from here.

const PAGE_SIZE = 30;
const ACTOR_TYPES = ["admin", "staff", "agent", "user", "system"] as const;

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-muted">—</span>;
  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-input bg-canvas p-2 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

export default function AuditLogPage() {
  const { t, locale } = useI18n();
  const [actorType, setActorType] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const filters = {
    actorType: actorType || undefined,
    action: action.trim().length >= 2 ? action.trim() : undefined,
    entityType: entityType.trim().length >= 2 ? entityType.trim() : undefined,
    from: from || undefined,
    to: to || undefined,
  };
  const entries = useQuery({
    queryKey: ["admin", "audit", filters, page],
    queryFn: () =>
      apiFetch<Paginated<AuditEntryDTO>>("/admin/audit", {
        query: { ...filters, page, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });
  const verify = useMutation({
    mutationFn: () => apiFetch<AuditVerificationDTO>("/admin/audit/verify"),
    onError: (err) => toastError(err, t),
  });
  const reset =
    <T,>(set: (v: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.audit.title")}
        subtitle={t("backoffice.audit.subtitle")}
        actions={
          <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate()}>
            <ShieldCheck aria-hidden />
            {t("backoffice.audit.verify")}
          </Button>
        }
      />
      {verify.data ? (
        verify.data.ok ? (
          <Alert tone="success" title={t("backoffice.audit.verified", { count: verify.data.checked })} />
        ) : (
          <Alert
            tone="error"
            title={t("backoffice.audit.broken", {
              seq: verify.data.brokenAt?.seq ?? "",
              reason: t(`backoffice.audit.reasons.${verify.data.brokenAt?.reason ?? "hash"}`),
            })}
          />
        )
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label={t("backoffice.audit.actorType")}>
          {(p) => (
            <Select {...p} value={actorType} onChange={(e) => reset(setActorType)(e.target.value)}>
              <option value="">{t("backoffice.audit.allActors")}</option>
              {ACTOR_TYPES.map((a) => (
                <option key={a} value={a}>
                  {t(`backoffice.audit.actorTypes.${a}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("backoffice.audit.action")}>
          {(p) => (
            <Input
              {...p}
              value={action}
              placeholder="payment."
              onChange={(e) => reset(setAction)(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("backoffice.audit.entityType")}>
          {(p) => (
            <Input
              {...p}
              value={entityType}
              placeholder="booking"
              onChange={(e) => reset(setEntityType)(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("backoffice.audit.from")}>
          {(p) => <Input {...p} type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />}
        </Field>
        <Field label={t("backoffice.audit.to")}>
          {(p) => <Input {...p} type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />}
        </Field>
      </div>

      {entries.isLoading ? (
        <PageLoader />
      ) : entries.error ? (
        <Alert tone="error" title={errorMessage(entries.error, t)} />
      ) : !entries.data?.items.length ? (
        <EmptyState title={t("backoffice.audit.empty")} />
      ) : (
        <>
          <TableCard>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.audit.seq")}</Th>
                  <Th>{t("backoffice.audit.at")}</Th>
                  <Th>{t("backoffice.audit.actor")}</Th>
                  <Th>{t("common.actions")}</Th>
                  <Th>{t("backoffice.audit.entity")}</Th>
                  <Th>{t("backoffice.audit.details")}</Th>
                </tr>
              </thead>
              <tbody>
                {entries.data.items.map((e) => (
                  <Tr key={e.id} className="align-top">
                    <Td className="tabular text-muted">{e.seq}</Td>
                    <Td className="whitespace-nowrap text-sm">{formatDateTime(e.at, locale)}</Td>
                    <Td>
                      <p className="font-medium">{e.actor.name ?? "—"}</p>
                      <p className="text-xs text-muted">{t(`backoffice.audit.actorTypes.${e.actor.type}`)}</p>
                    </Td>
                    <Td>
                      <Badge>{e.action}</Badge>
                    </Td>
                    <Td className="text-sm">
                      {e.entity.type}
                      {e.entity.id ? (
                        <p className="font-mono text-xs text-muted">{e.entity.id.slice(0, 8)}</p>
                      ) : null}
                    </Td>
                    <Td className="min-w-64">
                      <details>
                        <summary className="cursor-pointer text-sm text-muted">
                          {t("backoffice.audit.hash")}{" "}
                          <span className="font-mono">{e.hash.slice(0, 12)}…</span>
                        </summary>
                        <div className="mt-2 space-y-2">
                          {e.oldData !== null ? (
                            <div>
                              <p className="text-xs font-semibold">{t("backoffice.audit.before")}</p>
                              <Json value={e.oldData} />
                            </div>
                          ) : null}
                          <div>
                            <p className="text-xs font-semibold">{t("backoffice.audit.after")}</p>
                            <Json value={e.newData} />
                          </div>
                          {e.ip ? <p className="text-xs text-muted">IP {e.ip}</p> : null}
                          <p className="break-all font-mono text-xs text-muted">{e.hash}</p>
                        </div>
                      </details>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
          <Pager page={page} pageSize={PAGE_SIZE} total={entries.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

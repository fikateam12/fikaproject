"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Search, UserRoundCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AgentTabs } from "@/components/portal/agent-tabs";
import { LocationSelect } from "@/components/portal/location-select";
import { Pager } from "@/components/portal/pager";
import { SetPasswordDialog } from "@/components/portal/set-password";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n, useT } from "@/lib/i18n";
import { formatPhone } from "@/shared/money";
import type { FieldAgentDTO, Paginated } from "@/shared/types";

const PAGE_SIZE = 25;

function AgentDialog({
  agent,
  open,
  onOpenChange,
}: {
  /** null adds a new agent. */
  agent: FieldAgentDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: "", phone: "", email: "", station: "", password: "" });
  useEffect(() => {
    if (!open) return;
    setForm({
      name: agent?.name ?? "",
      phone: agent?.phone.replace("+250", "") ?? "",
      email: agent?.email ?? "",
      station: agent?.homeStation?.id ?? "",
      password: "",
    });
  }, [open, agent]);
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        name: form.name,
        phone: form.phone,
        email: form.email,
        homeStationId: form.station || null,
      };
      return agent
        ? apiFetch<FieldAgentDTO>(`/admin/agents/${agent.id}`, { method: "PATCH", body: fields })
        : apiFetch<FieldAgentDTO>("/admin/agents", {
            method: "POST",
            body: { ...fields, password: form.password },
          });
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "agents"] });
      toast.success(
        agent
          ? t("backoffice.agents.updated")
          : t("backoffice.agents.added", { name: saved.name, code: saved.agentCode }),
      );
      onOpenChange(false);
    },
  });
  const valid =
    form.name.trim().length >= 2 &&
    form.phone.replace(/\D/g, "").length >= 9 &&
    (!!agent || form.password.length >= 8);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={agent ? t("backoffice.agents.edit") : t("backoffice.agents.add")}
      description={agent?.agentCode}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("common.name")} className="sm:col-span-2">
          {(p) => (
            <Input
              placeholder={t("auth.namePlaceholder")}
              {...p}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
          )}
        </Field>
        <Field label={t("common.phone")}>
          {(p) => (
            <PhoneInput
              {...p}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d\s]/g, "") })}
            />
          )}
        </Field>
        <Field label={t("common.email")} optional={t("common.optional")}>
          {(p) => (
            <Input
              placeholder={t("auth.emailPlaceholder")}
              {...p}
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("backoffice.agents.homeStation")} className="sm:col-span-2">
          {(p) => (
            <LocationSelect
              {...p}
              stationsOnly
              value={form.station}
              onChange={(station) => setForm({ ...form, station })}
            />
          )}
        </Field>
        {agent ? null : (
          <Field
            label={t("backoffice.firstPassword")}
            hint={t("backoffice.firstPasswordHint")}
            className="sm:col-span-2"
          >
            {(p) => (
              <Input
                placeholder={t("placeholders.newPassword")}
                {...p}
                autoComplete="off"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

export default function AdminAgentsPage() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<FieldAgentDTO | null | "new">(null);
  const [passwordFor, setPasswordFor] = useState<FieldAgentDTO | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "agents", search.trim(), page],
    queryFn: () =>
      apiFetch<Paginated<FieldAgentDTO>>("/admin/agents", {
        query: { q: search.trim() || undefined, page, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });
  const toggle = useMutation({
    mutationFn: (agent: FieldAgentDTO) =>
      apiFetch<FieldAgentDTO>(`/admin/agents/${agent.id}`, {
        method: "PATCH",
        body: { active: !agent.active },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "agents"] });
      toast.success(t("backoffice.agents.updated"));
    },
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.agents.title")}
        subtitle={t("backoffice.agents.subtitle")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("backoffice.agents.add")}
          </Button>
        }
      />
      <AgentTabs />
      <div className="relative w-full sm:w-80">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t("backoffice.agents.searchPlaceholder")}
          aria-label={t("common.search")}
          className="pl-9"
        />
      </div>
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.items.length ? (
          <EmptyState icon={<UserRoundCheck className="size-5" />} title={t("backoffice.agents.empty")} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.agents.columns.agent")}</Th>
                  <Th>{t("backoffice.agents.columns.code")}</Th>
                  <Th>{t("backoffice.agents.columns.station")}</Th>
                  <Th>{t("backoffice.agents.columns.lastLogin")}</Th>
                  <Th>{t("backoffice.agents.columns.status")}</Th>
                  <Th>
                    <span className="sr-only">{t("common.actions")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <Tr key={a.id}>
                    <Td>
                      <p className="font-medium">{a.name}</p>
                      <p className="text-sm text-muted tabular">{formatPhone(a.phone)}</p>
                    </Td>
                    <Td className="font-mono text-sm">{a.agentCode}</Td>
                    <Td className="text-sm">{a.homeStation?.name ?? "—"}</Td>
                    <Td className="whitespace-nowrap text-sm text-muted">
                      {a.lastLoginAt ? formatDateTime(a.lastLoginAt, locale) : t("common.never")}
                    </Td>
                    <Td>
                      <StatusBadge kind="account" status={a.active ? "active" : "inactive"} />
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        aria-label={t("common.edit")}
                        onClick={() => setEditing(a)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        aria-label={t("backoffice.company.setPassword")}
                        onClick={() => setPasswordFor(a)}
                      >
                        <KeyRound aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggle.mutate(a)}
                        disabled={toggle.isPending}
                      >
                        {a.active ? t("backoffice.company.deactivate") : t("backoffice.company.activate")}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
          </>
        )}
      </TableCard>
      <AgentDialog
        agent={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <SetPasswordDialog
        path={`/admin/agents/${passwordFor?.id}/password`}
        name={passwordFor ? `${passwordFor.name} · ${passwordFor.agentCode}` : ""}
        open={!!passwordFor}
        onOpenChange={(open) => !open && setPasswordFor(null)}
      />
    </div>
  );
}

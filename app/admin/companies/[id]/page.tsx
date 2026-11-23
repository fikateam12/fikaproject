"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Copy, ImageUp, KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CompanyLogo } from "@/components/company-logo";
import { LocationSelect } from "@/components/portal/location-select";
import { SetPasswordDialog } from "@/components/portal/set-password";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput, Select, Textarea } from "@/components/ui/form";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDate, formatDateTime } from "@/lib/format";
import { useI18n, useT } from "@/lib/i18n";
import { formatPhone } from "@/shared/money";
import type { ApiKeyDTO, CompanyDetailDTO, IssuedApiKeyDTO, StaffMemberDTO } from "@/shared/types";

const digits = (value: string) => value.replace(/[^\d\s]/g, "");
const NEW_ACCOUNT = { role: "operator_admin", name: "", phone: "", email: "", stationId: "", password: "" };

function EditCompanyDialog({
  company,
  open,
  onOpenChange,
}: {
  company: CompanyDetailDTO;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    registrationNumber: "",
    tin: "",
    contactPhone: "",
    contactEmail: "",
    hq: "",
  });
  useEffect(() => {
    if (!open) return;
    setForm({
      name: company.name,
      registrationNumber: company.registrationNumber,
      tin: company.tin ?? "",
      contactPhone: company.contactPhone.replace("+250", ""),
      contactEmail: company.contactEmail ?? "",
      hq: company.headquarters?.id ?? "",
    });
  }, [open, company]);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<CompanyDetailDTO>(`/admin/companies/${company.id}`, {
        method: "PATCH",
        body: {
          name: form.name,
          registrationNumber: form.registrationNumber,
          // Agencies registered before the TIN was asked may still have none.
          tin: form.tin || undefined,
          contactPhone: form.contactPhone,
          contactEmail: form.contactEmail,
          headquartersId: form.hq || null,
        },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["admin", "company", company.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["admin", "companies"] });
      toast.success(t("backoffice.company.updated"));
      onOpenChange(false);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("backoffice.company.editDetails")}
      footer={
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("backoffice.companies.name")} className="sm:col-span-2">
          {(p) => (
            <Input
              placeholder={t("placeholders.companyName")}
              {...p}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("backoffice.companies.registrationNumber")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.registrationNumber")}
              {...p}
              value={form.registrationNumber}
              onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("backoffice.companies.tin")} hint={t("backoffice.companies.tinHint")}>
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              maxLength={9}
              value={form.tin}
              onChange={(e) => setForm({ ...form, tin: e.target.value.replace(/\D/g, "") })}
              placeholder="100234567"
            />
          )}
        </Field>
        <Field label={t("backoffice.companies.headquarters")} optional={t("common.optional")}>
          {(p) => (
            <LocationSelect {...p} stationsOnly value={form.hq} onChange={(hq) => setForm({ ...form, hq })} />
          )}
        </Field>
        <Field label={t("backoffice.companies.contactPhone")}>
          {(p) => (
            <PhoneInput
              {...p}
              value={form.contactPhone}
              onChange={(e) => setForm({ ...form, contactPhone: digits(e.target.value) })}
            />
          )}
        </Field>
        <Field label={t("backoffice.companies.contactEmail")} optional={t("common.optional")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.companyEmail")}
              {...p}
              type="email"
              value={form.contactEmail}
              onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

/** The company's logo, shown in search results and on tickets (SRS 4.1, 4.4). */
function LogoCard({ company }: { company: CompanyDetailDTO }) {
  const t = useT();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const saved = (updated: CompanyDetailDTO) => {
    queryClient.setQueryData(["admin", "company", company.id], updated);
    void queryClient.invalidateQueries({ queryKey: ["admin", "companies"] });
  };
  const upload = useMutation({
    mutationFn: (file: File) =>
      apiFetch<CompanyDetailDTO>(`/admin/companies/${company.id}/logo`, { method: "PUT", file }),
    onSuccess: (updated) => {
      saved(updated);
      toast.success(t("backoffice.company.logoSaved"));
    },
    onError: (err) => toastError(err, t),
  });
  const remove = useMutation({
    mutationFn: () => apiFetch<CompanyDetailDTO>(`/admin/companies/${company.id}/logo`, { method: "DELETE" }),
    onSuccess: saved,
    onError: (err) => toastError(err, t),
  });
  return (
    <Card>
      <CardHeader title={t("backoffice.company.logo")} subtitle={t("backoffice.company.logoHint")} />
      <CardBody className="flex flex-wrap items-center gap-4">
        <CompanyLogo name={company.name} url={company.logoUrl} size={64} className="border border-line" />
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = "";
          }}
        />
        <Button variant="outline" loading={upload.isPending} onClick={() => input.current?.click()}>
          <ImageUp aria-hidden />
          {company.logoUrl ? t("backoffice.company.logoChange") : t("backoffice.company.logoUpload")}
        </Button>
        {company.logoUrl ? (
          <Button variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>
            <Trash2 aria-hidden />
            {t("common.remove")}
          </Button>
        ) : null}
      </CardBody>
    </Card>
  );
}

function SuspendDialog({
  company,
  open,
  onOpenChange,
}: {
  company: CompanyDetailDTO;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const suspend = useMutation({
    mutationFn: () =>
      apiFetch<CompanyDetailDTO>(`/admin/companies/${company.id}/suspend`, {
        method: "POST",
        body: { reason },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["admin", "company", company.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["admin", "companies"] });
      toast.success(t("backoffice.company.suspended", { name: company.name }));
      onOpenChange(false);
    },
    onError: (err) => toastError(err, t),
  });
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("backoffice.company.suspendTitle", { name: company.name })}
      body={t("backoffice.company.suspendBody")}
      confirmLabel={t("backoffice.company.suspend")}
      danger
      loading={suspend.isPending}
      onConfirm={() => reason.trim().length >= 3 && suspend.mutate()}
    >
      <Field label={t("backoffice.company.reason")}>
        {(p) => (
          <Textarea
            placeholder={t("placeholders.reason")}
            {...p}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function AccountDialog({
  companyId,
  open,
  onOpenChange,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(NEW_ACCOUNT);
  useEffect(() => {
    if (open) setForm(NEW_ACCOUNT);
  }, [open]);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<StaffMemberDTO>(`/admin/companies/${companyId}/staff`, {
        method: "POST",
        body: { ...form, stationId: form.role === "operator_admin" ? null : form.stationId },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "company", companyId] });
      toast.success(t("backoffice.company.accountAdded"));
      onOpenChange(false);
    },
  });
  const valid =
    form.name.trim().length >= 2 &&
    (form.phone.replace(/\D/g, "").length >= 9 || form.email.includes("@")) &&
    form.password.length >= 8 &&
    (form.role === "operator_admin" || !!form.stationId);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("backoffice.company.addAccount")}
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.add")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {save.error ? (
          <Alert tone="error" className="sm:col-span-2" title={errorMessage(save.error, t)} />
        ) : null}
        <Field label={t("backoffice.company.role")}>
          {(p) => (
            <Select {...p} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="operator_admin">{t("statuses.role.operator_admin")}</option>
              <option value="branch_manager">{t("statuses.role.branch_manager")}</option>
              <option value="station_agent">{t("statuses.role.station_agent")}</option>
            </Select>
          )}
        </Field>
        {form.role !== "operator_admin" ? (
          <Field label={t("backoffice.company.station")}>
            {(p) => (
              <LocationSelect
                {...p}
                stationsOnly
                value={form.stationId}
                onChange={(stationId) => setForm({ ...form, stationId })}
              />
            )}
          </Field>
        ) : (
          <div />
        )}
        <Field label={t("common.name")} className="sm:col-span-2">
          {(p) => (
            <Input
              placeholder={t("auth.namePlaceholder")}
              {...p}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("common.phone")}>
          {(p) => (
            <PhoneInput
              {...p}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: digits(e.target.value) })}
            />
          )}
        </Field>
        <Field label={t("common.email")}>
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
      </div>
    </Dialog>
  );
}

function Accounts({ company }: { company: CompanyDetailDTO }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [passwordFor, setPasswordFor] = useState<StaffMemberDTO | null>(null);
  const toggle = useMutation({
    mutationFn: (member: StaffMemberDTO) =>
      apiFetch<StaffMemberDTO>(`/admin/staff/${member.id}`, {
        method: "PATCH",
        body: { active: !member.active },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "company", company.id] });
      toast.success(t("backoffice.company.accountUpdated"));
    },
    onError: (err) => toastError(err, t),
  });
  return (
    <Card>
      <CardHeader
        title={t("backoffice.company.accounts")}
        subtitle={t("backoffice.company.accountsHint")}
        action={
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("backoffice.company.addAccount")}
          </Button>
        }
      />
      <CardBody className="px-0 pb-0">
        <Table>
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("backoffice.company.role")}</Th>
              <Th>{t("backoffice.company.station")}</Th>
              <Th>{t("backoffice.company.lastLogin")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>
                <span className="sr-only">{t("common.actions")}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {company.staff.map((m) => (
              <Tr key={m.id}>
                <Td>
                  <p className="font-medium">{m.name}</p>
                  <p className="text-sm text-muted">
                    {[formatPhone(m.phone), m.email].filter(Boolean).join(" · ")}
                  </p>
                </Td>
                <Td className="text-sm">{t(`statuses.role.${m.role}`)}</Td>
                <Td className="text-sm">{m.station?.name ?? "—"}</Td>
                <Td className="whitespace-nowrap text-sm text-muted">
                  {m.lastLoginAt ? formatDateTime(m.lastLoginAt, locale) : t("common.never")}
                </Td>
                <Td>
                  <StatusBadge kind="account" status={m.active ? "active" : "inactive"} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" size="sm" onClick={() => setPasswordFor(m)}>
                    <KeyRound aria-hidden />
                    {t("backoffice.company.setPassword")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toggle.mutate(m)}
                    disabled={toggle.isPending}
                  >
                    {m.active ? t("backoffice.company.deactivate") : t("backoffice.company.activate")}
                  </Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </CardBody>
      <AccountDialog companyId={company.id} open={adding} onOpenChange={setAdding} />
      <SetPasswordDialog
        path={`/admin/staff/${passwordFor?.id}/password`}
        name={passwordFor?.name ?? ""}
        open={!!passwordFor}
        onOpenChange={(open) => !open && setPasswordFor(null)}
      />
    </Card>
  );
}

function ApiKeys({ companyId }: { companyId: string }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<IssuedApiKeyDTO | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyDTO | null>(null);
  const keys = useQuery({
    queryKey: ["admin", "api-keys", companyId],
    queryFn: () => apiFetch<ApiKeyDTO[]>(`/admin/companies/${companyId}/api-keys`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "api-keys", companyId] });
  const issue = useMutation({
    mutationFn: () =>
      apiFetch<IssuedApiKeyDTO>(`/admin/companies/${companyId}/api-keys`, { method: "POST", body: { name } }),
    onSuccess: (key) => {
      setIssued(key);
      setName("");
      void refresh();
    },
    onError: (err) => toastError(err, t),
  });
  const revoke = useMutation({
    mutationFn: (key: ApiKeyDTO) => apiFetch(`/admin/api-keys/${key.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setRevoking(null);
      void refresh();
    },
    onError: (err) => toastError(err, t),
  });
  return (
    <Card>
      <CardHeader title={t("backoffice.company.apiKeys")} subtitle={t("backoffice.company.apiKeysHint")} />
      <CardBody className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length >= 2) issue.mutate();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("backoffice.company.keyNamePlaceholder")}
            aria-label={t("backoffice.company.keyName")}
          />
          <Button type="submit" variant="outline" loading={issue.isPending} disabled={name.trim().length < 2}>
            {t("backoffice.company.issueKey")}
          </Button>
        </form>
        {issued ? (
          <Alert tone="warning" title={t("backoffice.company.keyIssued")}>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-input bg-paper px-2 py-1 font-mono text-sm">
                {issued.key}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void navigator.clipboard.writeText(issued.key).then(() => toast.success(t("common.copied")))
                }
              >
                <Copy aria-hidden />
                {t("common.copy")}
              </Button>
            </div>
          </Alert>
        ) : null}
        {!keys.data?.length ? (
          <p className="text-sm text-muted">{t("backoffice.company.noKeys")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {keys.data.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{k.name}</p>
                  <p className="text-sm text-muted">
                    <span className="font-mono">{k.prefix}…</span> ·{" "}
                    {k.revokedAt
                      ? t("backoffice.company.revokedOn", { date: formatDate(k.revokedAt, locale) })
                      : t("backoffice.company.createdOn", { date: formatDate(k.createdAt, locale) })}
                    {k.lastUsedAt
                      ? ` · ${t("backoffice.company.lastUsed", { date: formatDateTime(k.lastUsedAt, locale) })}`
                      : ""}
                  </p>
                </div>
                {k.revokedAt ? null : (
                  <Button variant="ghost" size="sm" className="text-error-ink" onClick={() => setRevoking(k)}>
                    {t("backoffice.company.revoke")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("backoffice.company.revokeTitle")}
        body={t("backoffice.company.revokeBody")}
        confirmLabel={t("backoffice.company.revoke")}
        danger
        loading={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking)}
      />
    </Card>
  );
}

export default function AdminCompanyPage() {
  const { t, locale } = useI18n();
  const { id } = useParams<{ id: string }>() ?? { id: "" };
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [suspending, setSuspending] = useState(false);
  const { data: company, isLoading } = useQuery({
    queryKey: ["admin", "company", id],
    queryFn: () => apiFetch<CompanyDetailDTO>(`/admin/companies/${id}`),
  });
  const reinstate = useMutation({
    mutationFn: () => apiFetch<CompanyDetailDTO>(`/admin/companies/${id}/reinstate`, { method: "POST" }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["admin", "company", id], updated);
      void queryClient.invalidateQueries({ queryKey: ["admin", "companies"] });
      toast.success(t("backoffice.company.reinstated", { name: updated.name }));
    },
    onError: (err) => toastError(err, t),
  });

  if (isLoading || !company) return <PageLoader />;
  const suspended = company.status === "suspended";

  return (
    <div className="space-y-6">
      <Link
        href="/admin/companies"
        className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t("backoffice.company.back")}
      </Link>
      <PageHeader
        title={company.name}
        subtitle={
          company.tin
            ? `${company.registrationNumber} · ${t("backoffice.companies.tin")} ${company.tin}`
            : company.registrationNumber
        }
        actions={
          <>
            <StatusBadge kind="company" status={company.status} />
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil aria-hidden />
              {t("backoffice.company.editDetails")}
            </Button>
            {suspended ? (
              <Button loading={reinstate.isPending} onClick={() => reinstate.mutate()}>
                {t("backoffice.company.reinstate")}
              </Button>
            ) : (
              <Button variant="danger" onClick={() => setSuspending(true)}>
                {t("backoffice.company.suspend")}
              </Button>
            )}
          </>
        }
      />
      {suspended && company.suspensionReason ? (
        <Alert
          tone="error"
          title={t("backoffice.company.suspendedBecause", { reason: company.suspensionReason })}
        />
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title={t("backoffice.company.details")} />
          <CardBody>
            <dl className="space-y-3 text-[15px]">
              <div>
                <dt className="text-sm text-muted">{t("backoffice.companies.contactPhone")}</dt>
                <dd className="tabular">{formatPhone(company.contactPhone)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("backoffice.companies.contactEmail")}</dt>
                <dd>{company.contactEmail ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("backoffice.companies.headquarters")}</dt>
                <dd>{company.headquarters?.name ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("backoffice.companies.columns.fleet")}</dt>
                <dd>
                  {t("backoffice.companies.fleetSummary", {
                    buses: company.counts.buses,
                    routes: company.counts.routes,
                  })}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("common.date")}</dt>
                <dd>{formatDate(company.createdAt, locale)}</dd>
              </div>
            </dl>
          </CardBody>
        </Card>
        <div className="space-y-6 xl:col-span-2">
          <LogoCard company={company} />
          <Accounts company={company} />
          <ApiKeys companyId={company.id} />
        </div>
      </div>

      <EditCompanyDialog company={company} open={editing} onOpenChange={setEditing} />
      <SuspendDialog company={company} open={suspending} onOpenChange={setSuspending} />
    </div>
  );
}

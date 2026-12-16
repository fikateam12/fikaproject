"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LocationSelect } from "@/components/portal/location-select";
import { SetPasswordDialog } from "@/components/portal/set-password";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput, Select, Switch } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, toastError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useI18n, useT } from "@/lib/i18n";
import { OPS } from "@/lib/operator";
import { formatPhone } from "@/shared/money";
import { DESK_PERMISSION_NAMES, type DeskPermission } from "@/shared/permissions";
import type { StaffMemberDTO } from "@/shared/types";

const STAFF = [...OPS, "staff"];

function CashierDialog({
  cashier,
  open,
  onOpenChange,
}: {
  cashier: StaffMemberDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // A branch manager's desk operators work at their branch; only the agency admin picks a bus park
  // and can add branch managers.
  const branch = user?.role === "branch_manager";
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    station: "",
    password: "",
    role: "station_agent",
    permissions: [...DESK_PERMISSION_NAMES] as DeskPermission[],
  });
  useEffect(() => {
    if (!open) return;
    setForm({
      name: cashier?.name ?? "",
      phone: cashier?.phone?.replace("+250", "") ?? "",
      email: cashier?.email ?? "",
      station: cashier?.station?.id ?? "",
      password: "",
      role: cashier?.role ?? "station_agent",
      permissions: cashier?.permissions ?? [...DESK_PERMISSION_NAMES],
    });
  }, [open, cashier]);
  const desk = form.role === "station_agent";
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        name: form.name,
        phone: form.phone,
        email: form.email,
        stationId: branch ? undefined : form.station,
        // SRS 2.1: what this desk operator may do at the desk.
        permissions: desk ? form.permissions : undefined,
      };
      return cashier
        ? apiFetch<StaffMemberDTO>(`/operator/staff/${cashier.id}`, { method: "PATCH", body: fields })
        : apiFetch<StaffMemberDTO>("/operator/staff", {
            method: "POST",
            body: { ...fields, password: form.password, role: branch ? "station_agent" : form.role },
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAFF });
      toast.success(cashier ? t("ops.staff.updated") : t("ops.staff.added"));
      onOpenChange(false);
    },
  });
  const contact = form.phone.replace(/\D/g, "").length >= 9 || form.email.includes("@");
  const valid =
    form.name.trim().length >= 2 &&
    contact &&
    (branch || !!form.station) &&
    (!desk || form.permissions.length > 0) &&
    (!!cashier || form.password.length >= 8);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={cashier ? t("ops.staff.edit") : t("ops.staff.add")}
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
        {branch || cashier ? null : (
          <Field label={t("ops.staff.role")} className="sm:col-span-2">
            {(p) => (
              <Select {...p} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="station_agent">{t("statuses.role.station_agent")}</option>
                <option value="branch_manager">{t("statuses.role.branch_manager")}</option>
              </Select>
            )}
          </Field>
        )}
        <Field label={t("common.name")} className="sm:col-span-2">
          {(p) => (
            <Input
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
        <p className="-mt-2 text-sm text-muted sm:col-span-2">{t("ops.staff.needContact")}</p>
        {branch ? null : (
          <Field label={t("ops.staff.station")} className="sm:col-span-2">
            {(p) => (
              <LocationSelect
                {...p}
                stationsOnly
                value={form.station}
                onChange={(station) => setForm({ ...form, station })}
              />
            )}
          </Field>
        )}
        {desk ? (
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">{t("ops.staff.permissions")}</legend>
            <p className="text-sm text-muted">{t("ops.staff.permissionsHint")}</p>
            {DESK_PERMISSION_NAMES.map((name) => (
              <Switch
                key={name}
                label={t(`ops.staff.permission.${name}`)}
                checked={form.permissions.includes(name)}
                onChange={(on) =>
                  setForm({
                    ...form,
                    permissions: on
                      ? DESK_PERMISSION_NAMES.filter((n) => n === name || form.permissions.includes(n))
                      : form.permissions.filter((n) => n !== name),
                  })
                }
              />
            ))}
          </fieldset>
        ) : null}
        {cashier ? null : (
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

export default function OperatorStaffPage() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: STAFF,
    queryFn: () => apiFetch<StaffMemberDTO[]>("/operator/staff"),
  });
  const [editing, setEditing] = useState<StaffMemberDTO | null | "new">(null);
  const [passwordFor, setPasswordFor] = useState<StaffMemberDTO | null>(null);
  const toggle = useMutation({
    mutationFn: (m: StaffMemberDTO) =>
      apiFetch(`/operator/staff/${m.id}`, { method: "PATCH", body: { active: !m.active } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAFF });
      toast.success(t("ops.staff.updated"));
    },
    onError: (err) => toastError(err, t),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("ops.staff.title")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("ops.staff.add")}
          </Button>
        }
      />
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.length ? (
          <EmptyState icon={<Users className="size-5" />} title={t("ops.staff.empty")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("ops.staff.columns.name")}</Th>
                <Th>{t("ops.staff.columns.role")}</Th>
                <Th>{t("ops.staff.columns.contact")}</Th>
                <Th>{t("ops.staff.columns.station")}</Th>
                <Th>{t("ops.staff.columns.lastLogin")}</Th>
                <Th>{t("ops.staff.columns.status")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {data.map((m) => (
                <Tr key={m.id}>
                  <Td className="font-medium">{m.name}</Td>
                  <Td>
                    <StatusBadge kind="role" status={m.role} />
                    {m.permissions && m.permissions.length < DESK_PERMISSION_NAMES.length ? (
                      <p className="mt-1 text-xs text-muted">
                        {m.permissions.map((name) => t(`ops.staff.permission.${name}`)).join(" · ")}
                      </p>
                    ) : null}
                  </Td>
                  <Td className="text-sm">{[formatPhone(m.phone), m.email].filter(Boolean).join(" · ")}</Td>
                  <Td className="text-sm">{m.station?.name ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-sm text-muted">
                    {m.lastLoginAt ? formatDateTime(m.lastLoginAt, locale) : t("common.never")}
                  </Td>
                  <Td>
                    <StatusBadge kind="account" status={m.active ? "active" : "inactive"} />
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("ops.staff.edit")}
                      onClick={() => setEditing(m)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("backoffice.company.setPassword")}
                      onClick={() => setPasswordFor(m)}
                    >
                      <KeyRound aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate(m)}
                    >
                      {m.active ? t("backoffice.company.deactivate") : t("backoffice.company.activate")}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </TableCard>
      <CashierDialog
        cashier={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <SetPasswordDialog
        path={`/operator/staff/${passwordFor?.id}/password`}
        name={passwordFor?.name ?? ""}
        open={!!passwordFor}
        onOpenChange={(open) => !open && setPasswordFor(null)}
      />
    </div>
  );
}

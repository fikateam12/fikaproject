"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronRight, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LocationSelect } from "@/components/portal/location-select";
import { Pager } from "@/components/portal/pager";
import { StatusBadge } from "@/components/status";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput } from "@/components/ui/form";
import { Chips } from "@/components/ui/segmented";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatPhone } from "@/shared/money";
import type { CompanyDetailDTO, CompanyDTO, Paginated } from "@/shared/types";

const FILTERS = ["all", "active", "pending", "suspended"] as const;
type Filter = (typeof FILTERS)[number];
const PAGE_SIZE = 25;

const EMPTY = {
  name: "",
  registrationNumber: "",
  tin: "",
  contactPhone: "",
  contactEmail: "",
  headquartersId: "",
  adminName: "",
  adminPhone: "",
  adminEmail: "",
  adminPassword: "",
};

function OnboardDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const set = (key: keyof typeof EMPTY) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const save = useMutation({
    mutationFn: () =>
      apiFetch<CompanyDetailDTO>("/admin/companies", {
        method: "POST",
        body: {
          name: form.name,
          registrationNumber: form.registrationNumber,
          tin: form.tin,
          contactPhone: form.contactPhone,
          contactEmail: form.contactEmail,
          headquartersId: form.headquartersId || null,
          admin: {
            name: form.adminName,
            phone: form.adminPhone,
            email: form.adminEmail,
            password: form.adminPassword,
          },
        },
      }),
    onSuccess: (company) => {
      toast.success(t("backoffice.companies.onboarded", { name: company.name }));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      onOpenChange(false);
      router.push(`/admin/companies/${company.id}`);
    },
  });

  useEffect(() => {
    if (open) {
      setForm(EMPTY);
      save.reset();
    }
  }, [open, save.reset]);

  const err = save.error;
  const fieldErr = (path: string) => (hasFieldError(err, path) ? t("errors.VALIDATION_ERROR") : undefined);
  const duplicate = err instanceof ApiError && err.code === "DUPLICATE" ? err.field : undefined;
  const valid =
    form.name.trim().length >= 2 &&
    form.registrationNumber.trim().length >= 2 &&
    /^\d{9}$/.test(form.tin) &&
    form.contactPhone.replace(/\D/g, "").length >= 9 &&
    form.adminName.trim().length >= 2 &&
    (form.adminPhone.replace(/\D/g, "").length >= 9 || form.adminEmail.includes("@")) &&
    form.adminPassword.length >= 8;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("backoffice.companies.onboard")}
      size="lg"
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("backoffice.companies.onboard")}
        </Button>
      }
    >
      <div className="space-y-6">
        {err && !duplicate ? <Alert tone="error" title={errorMessage(err, t)} /> : null}
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="font-semibold sm:col-span-2">{t("backoffice.companies.companySection")}</h3>
          <Field label={t("backoffice.companies.name")} className="sm:col-span-2">
            {(p) => (
              <Input
                placeholder={t("placeholders.companyName")}
                {...p}
                value={form.name}
                onChange={(e) => set("name")(e.target.value)}
                autoFocus
              />
            )}
          </Field>
          <Field
            label={t("backoffice.companies.registrationNumber")}
            error={duplicate === "registration_number" ? t("errors.DUPLICATE") : undefined}
          >
            {(p) => (
              <Input
                placeholder={t("placeholders.registrationNumber")}
                {...p}
                value={form.registrationNumber}
                onChange={(e) => set("registrationNumber")(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("backoffice.companies.tin")}
            hint={t("backoffice.companies.tinHint")}
            error={duplicate === "tin" ? t("errors.DUPLICATE") : undefined}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                maxLength={9}
                value={form.tin}
                onChange={(e) => set("tin")(e.target.value.replace(/\D/g, ""))}
                placeholder="100234567"
              />
            )}
          </Field>
          <Field label={t("backoffice.companies.headquarters")} optional={t("common.optional")}>
            {(p) => (
              <LocationSelect
                {...p}
                stationsOnly
                value={form.headquartersId}
                onChange={set("headquartersId")}
              />
            )}
          </Field>
          <Field
            label={t("backoffice.companies.contactPhone")}
            error={fieldErr("contactPhone") && t("errors.PHONE_INVALID")}
          >
            {(p) => (
              <PhoneInput
                {...p}
                value={form.contactPhone}
                onChange={(e) => set("contactPhone")(e.target.value.replace(/[^\d\s]/g, ""))}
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
                onChange={(e) => set("contactEmail")(e.target.value)}
              />
            )}
          </Field>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <h3 className="font-semibold">{t("backoffice.companies.adminSection")}</h3>
            <p className="text-sm text-muted">{t("backoffice.companies.adminHint")}</p>
          </div>
          <Field label={t("common.name")} className="sm:col-span-2">
            {(p) => (
              <Input
                placeholder={t("auth.namePlaceholder")}
                {...p}
                value={form.adminName}
                onChange={(e) => set("adminName")(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("common.phone")}
            error={
              hasFieldError(err, "admin.phone")
                ? t("errors.PHONE_INVALID")
                : duplicate === "phone_number"
                  ? t("errors.DUPLICATE")
                  : undefined
            }
          >
            {(p) => (
              <PhoneInput
                {...p}
                value={form.adminPhone}
                onChange={(e) => set("adminPhone")(e.target.value.replace(/[^\d\s]/g, ""))}
              />
            )}
          </Field>
          <Field
            label={t("common.email")}
            error={
              hasFieldError(err, "admin.email")
                ? t("errors.EMAIL_INVALID")
                : duplicate === "email"
                  ? t("errors.DUPLICATE")
                  : undefined
            }
          >
            {(p) => (
              <Input
                placeholder={t("auth.emailPlaceholder")}
                {...p}
                type="email"
                value={form.adminEmail}
                onChange={(e) => set("adminEmail")(e.target.value)}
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
                type="text"
                autoComplete="off"
                value={form.adminPassword}
                onChange={(e) => set("adminPassword")(e.target.value)}
              />
            )}
          </Field>
        </section>
      </div>
    </Dialog>
  );
}

export default function AdminCompaniesPage() {
  const t = useT();
  const [status, setStatus] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [onboarding, setOnboarding] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "companies", status, search.trim(), page],
    queryFn: () =>
      apiFetch<Paginated<CompanyDTO>>("/admin/companies", {
        query: { status, q: search.trim() || undefined, page, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.companies.title")}
        subtitle={t("backoffice.companies.subtitle")}
        actions={
          <Button onClick={() => setOnboarding(true)}>
            <Plus aria-hidden />
            {t("backoffice.companies.onboard")}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Chips
          label={t("common.filter")}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={FILTERS.map((f) => ({ value: f, label: t(`backoffice.companies.filters.${f}`) }))}
        />
        <div className="relative ml-auto w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t("backoffice.companies.searchPlaceholder")}
            aria-label={t("common.search")}
            className="pl-9"
          />
        </div>
      </div>
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.items.length ? (
          <EmptyState icon={<Building2 className="size-5" />} title={t("backoffice.companies.empty")} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.companies.columns.company")}</Th>
                  <Th>{t("backoffice.companies.columns.registration")}</Th>
                  <Th>{t("backoffice.companies.columns.contact")}</Th>
                  <Th>{t("backoffice.companies.columns.fleet")}</Th>
                  <Th>{t("backoffice.companies.columns.status")}</Th>
                  <Th>
                    <span className="sr-only">{t("common.view")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <Tr key={c.id}>
                    <Td>
                      <Link
                        href={`/admin/companies/${c.id}`}
                        className="flex items-center gap-3 font-medium hover:underline"
                      >
                        <Avatar name={c.name} className="size-9" />
                        {c.name}
                      </Link>
                    </Td>
                    <Td className="font-mono text-sm">{c.registrationNumber}</Td>
                    <Td>
                      <p className="text-sm tabular">{formatPhone(c.contactPhone)}</p>
                      {c.contactEmail ? <p className="text-sm text-muted">{c.contactEmail}</p> : null}
                    </Td>
                    <Td className="whitespace-nowrap text-sm text-muted">
                      {t("backoffice.companies.fleetSummary", {
                        buses: c.counts.buses,
                        routes: c.counts.routes,
                      })}
                    </Td>
                    <Td>
                      <StatusBadge kind="company" status={c.status} />
                    </Td>
                    <Td className="text-right">
                      <Link
                        href={`/admin/companies/${c.id}`}
                        aria-label={`${t("common.view")} ${c.name}`}
                        className="inline-flex text-muted hover:text-ink"
                      >
                        <ChevronRight className="size-5" aria-hidden />
                      </Link>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
          </>
        )}
      </TableCard>
      <OnboardDialog open={onboarding} onOpenChange={setOnboarding} />
    </div>
  );
}

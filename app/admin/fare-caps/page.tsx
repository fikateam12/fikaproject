"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge, Pencil, Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LocationSelect } from "@/components/portal/location-select";
import { Pager } from "@/components/portal/pager";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { Paginated, RuraCapDTO } from "@/shared/types";

const PAGE_SIZE = 50;
const SOURCE_TONE = { rura: "neutral", admin: "info", test: "warning" } as const;

/** Adds a cap, or with `cap` given changes its amount (the stops of a cap don't change). */
function CapDialog({
  cap,
  open,
  onOpenChange,
}: {
  cap: RuraCapDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ origin: "", destination: "", via: "", amount: "", distance: "" });
  useEffect(() => {
    if (!open) return;
    setForm({
      origin: cap?.origin.id ?? "",
      destination: cap?.destination.id ?? "",
      via: cap?.via?.id ?? "",
      amount: cap ? String(cap.capRwf) : "",
      distance: cap?.distanceKm ? String(cap.distanceKm) : "",
    });
  }, [open, cap]);
  const save = useMutation({
    mutationFn: () =>
      cap
        ? apiFetch<RuraCapDTO>(`/admin/fare-caps/${cap.id}`, {
            method: "PATCH",
            body: { capRwf: Number(form.amount) },
          })
        : apiFetch<RuraCapDTO>("/admin/fare-caps", {
            method: "PUT",
            body: {
              originId: form.origin,
              destinationId: form.destination,
              viaId: form.via || null,
              capRwf: Number(form.amount),
              distanceKm: form.distance ? Number(form.distance) : null,
            },
          }),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "fare-caps"] });
      if (saved.routesAboveCap) {
        toast.warning(t("backoffice.fareCaps.savedWithViolations", { count: saved.routesAboveCap }));
      } else {
        toast.success(t("backoffice.fareCaps.saved"));
      }
      onOpenChange(false);
    },
  });
  const amount = Number(form.amount);
  const valid =
    Number.isInteger(amount) &&
    amount > 0 &&
    !!form.origin &&
    !!form.destination &&
    form.origin !== form.destination;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={cap ? t("backoffice.fareCaps.editCap") : t("backoffice.fareCaps.setCap")}
      description={cap ? `${cap.origin.name} – ${cap.destination.name}` : undefined}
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
        {cap ? null : (
          <>
            <Field label={t("backoffice.fareCaps.origin")}>
              {(p) => (
                <LocationSelect
                  {...p}
                  value={form.origin}
                  onChange={(origin) => setForm({ ...form, origin })}
                />
              )}
            </Field>
            <Field label={t("backoffice.fareCaps.destination")}>
              {(p) => (
                <LocationSelect
                  {...p}
                  value={form.destination}
                  exclude={[form.origin]}
                  onChange={(destination) => setForm({ ...form, destination })}
                />
              )}
            </Field>
            <Field
              label={t("backoffice.fareCaps.via")}
              optional={t("common.optional")}
              hint={t("backoffice.fareCaps.viaHint")}
              className="sm:col-span-2"
            >
              {(p) => (
                <LocationSelect
                  {...p}
                  value={form.via}
                  exclude={[form.origin, form.destination]}
                  onChange={(via) => setForm({ ...form, via })}
                />
              )}
            </Field>
          </>
        )}
        <Field label={t("backoffice.fareCaps.cap")}>
          {(p) => (
            <Input
              placeholder={t("placeholders.amountRwf")}
              {...p}
              inputMode="numeric"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, "") })}
              autoFocus={!!cap}
            />
          )}
        </Field>
        {cap ? null : (
          <Field label={t("backoffice.fareCaps.distance")} optional={t("common.optional")}>
            {(p) => (
              <Input
                placeholder={t("placeholders.distanceKm")}
                {...p}
                inputMode="decimal"
                value={form.distance}
                onChange={(e) => setForm({ ...form, distance: e.target.value.replace(/[^\d.]/g, "") })}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

export default function AdminFareCapsPage() {
  const t = useT();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<RuraCapDTO | null | "new">(null);
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "fare-caps", search.trim(), page],
    queryFn: () =>
      apiFetch<Paginated<RuraCapDTO>>("/fare-caps", {
        query: { q: search.trim() || undefined, page, pageSize: PAGE_SIZE },
      }),
    placeholderData: (previous) => previous,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.fareCaps.title")}
        subtitle={t("backoffice.fareCaps.subtitle")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("backoffice.fareCaps.setCap")}
          </Button>
        }
      />
      <div className="relative w-full sm:w-80">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t("backoffice.fareCaps.searchPlaceholder")}
          aria-label={t("common.search")}
          className="pl-9"
        />
      </div>
      <TableCard>
        {isLoading ? (
          <PageLoader />
        ) : !data?.items.length ? (
          <EmptyState icon={<Gauge className="size-5" />} title={t("backoffice.fareCaps.empty")} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>{t("backoffice.fareCaps.columns.between")}</Th>
                  <Th>{t("backoffice.fareCaps.columns.road")}</Th>
                  <Th className="text-right">{t("backoffice.fareCaps.columns.cap")}</Th>
                  <Th>{t("backoffice.fareCaps.columns.source")}</Th>
                  <Th>{t("backoffice.fareCaps.columns.routes")}</Th>
                  <Th>
                    <span className="sr-only">{t("common.actions")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <Tr key={c.id}>
                    <Td className="font-medium">
                      {c.origin.name} – {c.destination.name}
                    </Td>
                    <Td className="text-sm text-muted">
                      {c.via
                        ? t("backoffice.fareCaps.viaRoad", { via: c.via.name })
                        : t("backoffice.fareCaps.direct")}
                    </Td>
                    <Td className="text-right font-semibold tabular">{formatRwf(c.capRwf)}</Td>
                    <Td>
                      <Badge tone={SOURCE_TONE[c.source]}>
                        {t(`backoffice.fareCaps.sources.${c.source}`)}
                      </Badge>
                    </Td>
                    <Td className="text-sm">
                      {c.routes}
                      {c.routesAboveCap ? (
                        <Badge tone="error" className="ml-2">
                          {t("backoffice.fareCaps.routesAbove", { count: c.routesAboveCap })}
                        </Badge>
                      ) : null}
                    </Td>
                    <Td className="text-right">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        aria-label={t("backoffice.fareCaps.editCap")}
                        onClick={() => setEditing(c)}
                      >
                        <Pencil aria-hidden />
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
      <CapDialog
        cap={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </div>
  );
}

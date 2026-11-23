"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { apiFetch } from "@/lib/api";
import { toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import type { CommissionDTO } from "@/shared/types";

/** Global platform settings of the Master System Admin (SRS 2.1). */
export default function AdminSettingsPage() {
  const t = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["admin", "commission"],
    queryFn: () => apiFetch<CommissionDTO>("/admin/settings/commission"),
  });
  const [model, setModel] = useState<CommissionDTO["model"]>("percent");
  const [value, setValue] = useState("");
  useEffect(() => {
    if (!data) return;
    setModel(data.model);
    setValue(String(data.value));
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      apiFetch<CommissionDTO>("/admin/settings/commission", {
        method: "PUT",
        body: { model, value: Number(value) },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(["admin", "commission"], saved);
      toast.success(t("backoffice.settings.saved"));
    },
    onError: (err) => toastError(err, t),
  });

  if (!data) return <PageLoader />;
  const n = Number(value);
  const valid = value !== "" && (model === "percent" ? n >= 0 && n <= 100 : Number.isInteger(n) && n >= 0);

  return (
    <div className="space-y-6">
      <PageHeader title={t("backoffice.settings.title")} />
      <Card className="max-w-xl">
        <CardHeader
          title={t("backoffice.settings.commission")}
          subtitle={t("backoffice.settings.commissionHint")}
        />
        <CardBody>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) save.mutate();
            }}
          >
            <Segmented
              label={t("backoffice.settings.commission")}
              value={model}
              onChange={setModel}
              options={[
                { value: "percent", label: t("backoffice.settings.percent") },
                { value: "flat", label: t("backoffice.settings.flat") },
              ]}
            />
            <Field
              label={
                model === "percent"
                  ? t("backoffice.settings.percentValue")
                  : t("backoffice.settings.flatValue")
              }
            >
              {(p) => (
                <Input
                  placeholder={"0"}
                  {...p}
                  inputMode="decimal"
                  value={value}
                  onChange={(e) =>
                    setValue(e.target.value.replace(model === "percent" ? /[^\d.]/g : /\D/g, ""))
                  }
                />
              )}
            </Field>
            <Button type="submit" loading={save.isPending} disabled={!valid}>
              {t("common.save")}
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageLoader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import type { ParcelRateDTO } from "@/shared/types";

// A company's parcel guide prices by size or type (SRS 6.3.2 "Manage Pricing Rates / Size Rules"):
// set by the agency owner, or by FIKA as a platform override. Desks start from them; the fee stays
// what the agent agrees with the sender.

export function RatesEditor({ path }: { path: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const rates = useQuery({
    queryKey: ["parcels", "rates", path],
    queryFn: () => apiFetch<ParcelRateDTO[]>(path),
  });
  const [rows, setRows] = useState<{ label: string; fee: string }[]>([]);
  useEffect(() => {
    if (rates.data) setRows(rates.data.map((r) => ({ label: r.label, fee: String(r.feeRwf) })));
  }, [rates.data]);

  const save = useMutation({
    mutationFn: () =>
      apiFetch<ParcelRateDTO[]>(path, {
        method: "PUT",
        body: {
          rates: rows
            .filter((r) => r.label.trim())
            .map((r) => ({ label: r.label.trim(), feeRwf: Number(r.fee) || 0 })),
        },
      }),
    onSuccess: () => {
      toast.success(t("parcels.report.ratesSaved"));
      void queryClient.invalidateQueries({ queryKey: ["parcels"] });
    },
    onError: (err) => toastError(err, t),
  });

  if (rates.isLoading) return <PageLoader />;
  return (
    <Card>
      <CardHeader title={t("parcels.report.rates")} subtitle={t("parcels.report.ratesHint")} />
      <CardBody className="space-y-3">
        {rows.map((row, i) => (
          <div key={`${i}-${rows.length}`} className="flex gap-2">
            <Input
              aria-label={t("parcels.report.rateLabel")}
              placeholder={t("parcels.report.rateLabel")}
              value={row.label}
              maxLength={60}
              onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
            />
            <Input
              placeholder={t("placeholders.amountRwf")}
              aria-label={t("parcels.form.fee")}
              inputMode="numeric"
              className="w-36 tabular"
              value={row.fee}
              onChange={(e) =>
                setRows(
                  rows.map((r, j) =>
                    j === i ? { ...r, fee: e.target.value.replace(/\D/g, "").slice(0, 8) } : r,
                  ),
                )
              }
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("common.remove")}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => setRows([...rows, { label: "", fee: "" }])}
            disabled={rows.length >= 30}
          >
            <Plus aria-hidden />
            {t("parcels.report.addRate")}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t("parcels.report.saveRates")}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

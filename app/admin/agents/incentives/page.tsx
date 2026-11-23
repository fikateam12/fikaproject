"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AgentTabs } from "@/components/portal/agent-tabs";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Alert, EmptyState, PageLoader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { Table, TableCard, Td, Th, Tr } from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import type { IncentiveTierDTO } from "@/shared/types";

// Incentive tiers for field agents (SRS 2.1 "set incentive tiers").

type Draft = { minBookings: string; perBookingRwf: string; perConversionRwf: string };
const FIELDS = ["minBookings", "perBookingRwf", "perConversionRwf"] as const;

const toDraft = (tier: IncentiveTierDTO): Draft => ({
  minBookings: String(tier.minBookings),
  perBookingRwf: String(tier.perBookingRwf),
  perConversionRwf: String(tier.perConversionRwf),
});

export default function AgentIncentivesPage() {
  const t = useT();
  const queryClient = useQueryClient();
  const tiers = useQuery({
    queryKey: ["admin", "agents", "incentives"],
    queryFn: () => apiFetch<IncentiveTierDTO[]>("/admin/agents/incentives"),
  });
  const [draft, setDraft] = useState<Draft[]>([]);
  useEffect(() => {
    if (tiers.data) setDraft(tiers.data.map(toDraft));
  }, [tiers.data]);

  const save = useMutation({
    mutationFn: () =>
      apiFetch<IncentiveTierDTO[]>("/admin/agents/incentives", {
        method: "PUT",
        body: {
          tiers: draft.map((d) => ({
            minBookings: Number(d.minBookings),
            perBookingRwf: Number(d.perBookingRwf),
            perConversionRwf: Number(d.perConversionRwf),
          })),
        },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(["admin", "agents", "incentives"], saved);
      void queryClient.invalidateQueries({ queryKey: ["admin", "agents", "leaderboard"] });
      toast.success(t("backoffice.agents.incentives.saved"));
    },
  });

  if (tiers.isLoading) return <PageLoader />;
  const valid = draft.every((d) => FIELDS.every((f) => /^\d+$/.test(d[f])));
  const set = (index: number, field: (typeof FIELDS)[number], value: string) =>
    setDraft((rows) =>
      rows.map((row, i) => (i === index ? { ...row, [field]: value.replace(/\D/g, "") } : row)),
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backoffice.agents.incentives.title")}
        subtitle={t("backoffice.agents.incentives.subtitle")}
      />
      <AgentTabs />
      {draft.length ? (
        <TableCard>
          <Table>
            <thead>
              <tr>
                <Th>{t("backoffice.agents.incentives.minBookings")}</Th>
                <Th>{t("backoffice.agents.incentives.perBooking")}</Th>
                <Th>{t("backoffice.agents.incentives.perConversion")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {draft.map((row, i) => (
                <Tr key={i}>
                  {FIELDS.map((field) => (
                    <Td key={field}>
                      <Input
                        placeholder={"0"}
                        inputMode="numeric"
                        aria-label={t(
                          field === "minBookings"
                            ? "backoffice.agents.incentives.minBookings"
                            : field === "perBookingRwf"
                              ? "backoffice.agents.incentives.perBooking"
                              : "backoffice.agents.incentives.perConversion",
                        )}
                        value={row[field]}
                        onChange={(e) => set(i, field, e.target.value)}
                        className="w-32 tabular"
                      />
                    </Td>
                  ))}
                  <Td className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("backoffice.agents.incentives.remove")}
                      onClick={() => setDraft((rows) => rows.filter((_, j) => j !== i))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableCard>
      ) : (
        <EmptyState title={t("backoffice.agents.incentives.none")} />
      )}
      {save.error ? <Alert tone="error" title={errorMessage(save.error, t)} /> : null}
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          disabled={draft.length >= 10}
          onClick={() =>
            setDraft((rows) => [...rows, { minBookings: "", perBookingRwf: "", perConversionRwf: "0" }])
          }
        >
          <Plus aria-hidden />
          {t("backoffice.agents.incentives.add")}
        </Button>
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}

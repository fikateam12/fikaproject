"use client";

import { useQuery } from "@tanstack/react-query";
import { Building2, Gauge, Percent, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { PageHeader, StatCard } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { CommissionDTO, Paginated } from "@/shared/types";

/** Number of rows behind a paginated admin list, read with a one-row page. */
function useTotal(path: string, query: Record<string, string> = {}) {
  return useQuery({
    queryKey: ["admin", "total", path, query],
    queryFn: () => apiFetch<Paginated<unknown>>(path, { query: { ...query, pageSize: 1 } }),
    select: (page) => page.total,
  });
}

export default function AdminOverviewPage() {
  const t = useT();
  const active = useTotal("/admin/companies", { status: "active" });
  const suspended = useTotal("/admin/companies", { status: "suspended" });
  const agents = useTotal("/admin/agents");
  const caps = useTotal("/fare-caps");
  const commission = useQuery({
    queryKey: ["admin", "commission"],
    queryFn: () => apiFetch<CommissionDTO>("/admin/settings/commission"),
  });
  const c = commission.data;

  return (
    <div className="space-y-6">
      <PageHeader title={t("backoffice.overview.title")} subtitle={t("backoffice.overview.subtitle")} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link href="/admin/companies" className="block">
          <StatCard
            highlight
            label={t("backoffice.overview.activeCompanies")}
            value={active.data ?? "—"}
            icon={<Building2 className="size-5" />}
            hint={
              suspended.data
                ? t("backoffice.overview.suspendedCompanies", { count: suspended.data })
                : undefined
            }
            hintTone="warning"
          />
        </Link>
        <Link href="/admin/agents" className="block">
          <StatCard
            label={t("backoffice.overview.fieldAgents")}
            value={agents.data ?? "—"}
            icon={<UserRoundCheck className="size-5" />}
          />
        </Link>
        <Link href="/admin/fare-caps" className="block">
          <StatCard
            label={t("backoffice.overview.fareCaps")}
            value={caps.data ?? "—"}
            icon={<Gauge className="size-5" />}
          />
        </Link>
        <Link href="/admin/settings" className="block">
          <StatCard
            label={t("backoffice.overview.commission")}
            value={c ? (c.model === "percent" ? `${c.value}%` : formatRwf(c.value)) : "—"}
            hint={
              c
                ? c.model === "percent"
                  ? t("backoffice.overview.percentOfFare", { value: c.value })
                  : t("backoffice.overview.flatPerTicket", { amount: formatRwf(c.value) })
                : undefined
            }
            icon={<Percent className="size-5" />}
          />
        </Link>
      </div>
    </div>
  );
}

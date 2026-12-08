"use client";

import { useQuery } from "@tanstack/react-query";
import { Ticket, UserPlus } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { BarChart } from "@/components/ui/charts";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatNumber, formatRwf } from "@/shared/money";
import type { AgentDashboardDTO, AgentPerformanceDTO } from "@/shared/types";

// The agent's own results (SRS 2.1 "personalized dashboard"): assisted bookings, passengers
// registered and how many of them have booked, hours at work, and incentives earned this month.

const percent = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);

function Figures({ title, figures }: { title: string; figures: AgentPerformanceDTO }) {
  const { t } = useI18n();
  const items = [
    [t("agentPortal.home.bookings"), formatNumber(figures.bookings)],
    [t("agentPortal.home.registrations"), formatNumber(figures.registrations)],
    [t("agentPortal.home.conversionRate"), percent(figures.conversionRate)],
    [t("agentPortal.home.activeHours"), formatNumber(figures.activeHours)],
  ];
  return (
    <section className="rounded-2xl bg-canvas p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-faint">{title}</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-2xl font-bold tabular">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-muted">
        {t("agentPortal.home.value")}:{" "}
        <span className="font-semibold text-ink tabular">{formatRwf(figures.valueRwf)}</span>
      </p>
    </section>
  );
}

export default function AgentHomePage() {
  const { t, locale } = useI18n();
  const dashboard = useQuery({
    queryKey: ["agent", "dashboard"],
    queryFn: () => apiFetch<AgentDashboardDTO>("/agent/dashboard"),
  });
  if (dashboard.isLoading) return <PageLoader />;
  if (!dashboard.data) return <Alert tone="error" title={errorMessage(dashboard.error, t)} />;
  const { agent, today, month, days } = dashboard.data;
  const { earnings } = month;

  return (
    <div className="space-y-5 pt-3">
      <div>
        <h1 className="text-2xl font-bold">
          {t("agentPortal.home.greeting", { name: agent.name.split(" ")[0] })}
        </h1>
        {agent.homeStation ? <p className="text-muted">{agent.homeStation.name}</p> : null}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <ButtonLink href="/agent/book" size="lg">
          <Ticket aria-hidden />
          {t("agentPortal.nav.book")}
        </ButtonLink>
        <ButtonLink href="/agent/register" size="lg" variant="outline">
          <UserPlus aria-hidden />
          {t("agentPortal.nav.register")}
        </ButtonLink>
      </div>

      <section className="rounded-2xl bg-ink p-5 text-white">
        <p className="text-sm text-neutral-300">{t("agentPortal.home.earned")}</p>
        <p className="mt-1 text-4xl font-bold tabular">{formatRwf(earnings.earnedRwf)}</p>
        <p className="mt-2 text-sm text-neutral-300">
          {earnings.tier
            ? t("agentPortal.home.tier", {
                count: earnings.tier.minBookings,
                perBooking: formatRwf(earnings.tier.perBookingRwf),
                perConversion: formatRwf(earnings.tier.perConversionRwf),
              })
            : t("agentPortal.home.noTier")}
        </p>
        <p className="mt-1 text-sm font-medium">
          {earnings.bookingsToNextTier !== null
            ? t("agentPortal.home.nextTier", { count: earnings.bookingsToNextTier })
            : earnings.tier
              ? t("agentPortal.home.topTier")
              : ""}
        </p>
      </section>

      <Figures title={t("agentPortal.home.today")} figures={today} />
      <Figures title={t("agentPortal.home.month")} figures={month} />

      <section className="rounded-2xl border border-line p-5">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-faint">
          {t("agentPortal.home.last14")}
        </h2>
        <BarChart
          caption={t("agentPortal.home.last14")}
          format={formatNumber}
          height={120}
          maxLabels={7}
          data={days.map((d) => ({
            label: d.date,
            value: d.bookings,
            display: formatDate(d.date, locale, { day: "numeric", month: "short", year: undefined }),
          }))}
        />
      </section>
    </div>
  );
}

"use client";

import { useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { formatDate } from "@/lib/format";
import { useI18n, useT } from "@/lib/i18n";
import { formatClock } from "@/shared/time";
import { SubNav } from "./sub-nav";

// System telemetry pages (SRS 2.1 "Real-time API monitoring, USSD session telemetry, SMS delivery
// logs"): they refresh every 15 seconds over the chosen period.

export const TELEMETRY_REFRESH_MS = 15_000;
const PERIODS = { h1: 1, h24: 24, d7: 168 } as const;
type Period = keyof typeof PERIODS;

export function TelemetryTabs() {
  const t = useT();
  return (
    <SubNav
      label={t("backoffice.nav.telemetry")}
      items={[
        { href: "/admin/telemetry", label: t("backoffice.telemetry.tabs.api") },
        { href: "/admin/telemetry/ussd", label: t("backoffice.telemetry.tabs.ussd") },
        { href: "/admin/telemetry/sms", label: t("backoffice.telemetry.tabs.sms") },
      ]}
    />
  );
}

/** The period picker and the hours it stands for. */
export function usePeriod(initial: Period = "h24") {
  const t = useT();
  const [period, setPeriod] = useState<Period>(initial);
  const picker = (
    <Segmented<Period>
      label={t("backoffice.telemetry.period")}
      value={period}
      onChange={setPeriod}
      options={(Object.keys(PERIODS) as Period[]).map((p) => ({
        value: p,
        label: t(`backoffice.telemetry.periods.${p}`),
      }))}
    />
  );
  return { hours: PERIODS[period], picker };
}

/** A bucket's label on a time chart: the clock time, with the day when buckets are hours. */
export function useBucketLabel() {
  const { locale } = useI18n();
  return (at: string, bucket: "minute" | "hour") =>
    bucket === "minute"
      ? formatClock(at)
      : `${formatDate(at, locale, { day: "numeric", month: "short", year: undefined })} ${formatClock(at)}`;
}

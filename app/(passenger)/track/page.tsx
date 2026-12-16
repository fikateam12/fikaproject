"use client";

import { useMutation } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { FlowHeader } from "@/components/passenger/shell";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { normalizeParcelCode, PARCEL_STATUSES } from "@/shared/parcels";
import type { ParcelTrackingDTO } from "@/shared/types";

// Track a parcel by the ID on its receipt (SRS 2.2 "Track Parcel Status"): where it is, nothing
// personal, no sign-in needed.

export default function TrackParcelPage() {
  const { t, locale } = useI18n();
  const [code, setCode] = useState("");
  const track = useMutation({
    mutationFn: () =>
      apiFetch<ParcelTrackingDTO>(
        `/parcels/track/${encodeURIComponent(normalizeParcelCode(code) ?? code.trim())}`,
      ),
  });
  const parcel = track.data;
  const reached = parcel ? PARCEL_STATUSES.indexOf(parcel.status) : -1;
  return (
    <div className="min-h-dvh pb-12">
      <FlowHeader title={t("parcels.track.title")} backHref="/" />
      <main className="space-y-6 px-6 py-6">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (normalizeParcelCode(code) !== null) track.mutate();
          }}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t("parcels.track.placeholder")}
            aria-label={t("parcels.track.placeholder")}
            className="font-mono uppercase"
          />
          <Button type="submit" disabled={normalizeParcelCode(code) === null} loading={track.isPending}>
            {t("parcels.track.button")}
          </Button>
        </form>
        {track.isError ? <Alert tone="error" title={t("parcels.track.notFound")} /> : null}
        {parcel ? (
          <section className="space-y-5">
            <div className="flex items-center gap-3">
              <CompanyLogo name={parcel.company.name} url={parcel.company.logoUrl} size={40} />
              <div className="min-w-0">
                <p className="font-semibold">{parcel.company.name}</p>
                <p className="text-sm text-muted">
                  {parcel.origin.name} → {parcel.destination.name}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xl font-bold">{parcel.code}</span>
              <StatusBadge kind="parcel" status={parcel.status} />
            </div>
            <ol className="space-y-3">
              {PARCEL_STATUSES.map((status, i) => (
                <li key={status} className="flex items-center gap-3">
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full border-2",
                      i <= reached ? "border-ink bg-ink text-white" : "border-line text-transparent",
                    )}
                  >
                    <Check className="size-4" aria-hidden />
                  </span>
                  <span className={i <= reached ? "font-medium" : "text-muted"}>
                    {t(`parcels.status.${status}`)}
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-sm text-muted">
              {t("parcels.track.sent")}: {formatDateTime(parcel.loggedAt, locale)}
              {parcel.deliveredAt
                ? ` · ${t("parcels.track.collected")}: ${formatDateTime(parcel.deliveredAt, locale)}`
                : ""}
            </p>
          </section>
        ) : null}
      </main>
    </div>
  );
}

"use client";

import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/status";
import { EmptyState } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { ParcelDTO } from "@/shared/types";

// A list of parcels with their status, for the desk dashboard, the exception queues and searches.

export function ParcelList({
  parcels,
  empty,
  action,
  onOpen,
}: {
  parcels: ParcelDTO[];
  empty: string;
  /** A button for each row, e.g. "Arrived". */
  action?: (parcel: ParcelDTO) => ReactNode;
  onOpen?: (parcel: ParcelDTO) => void;
}) {
  const { t, locale } = useI18n();
  if (!parcels.length) return <EmptyState title={empty} className="py-8" />;
  return (
    <ul className="divide-y divide-line">
      {parcels.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
          <button
            type="button"
            className="min-w-0 flex-1 text-left disabled:cursor-default"
            onClick={() => onOpen?.(p)}
            disabled={!onOpen}
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold">{p.code}</span>
              <StatusBadge kind="parcel" status={p.status} />
              {p.unclaimed ? (
                <span className="inline-flex items-center gap-1 text-sm text-warning-ink">
                  <AlertTriangle className="size-4" aria-hidden />
                  {t("parcels.unclaimed")}
                </span>
              ) : null}
              {p.dispute && !p.dispute.resolvedAt ? (
                <span className="text-sm font-medium text-error-ink">{t("parcels.search.disputed")}</span>
              ) : null}
            </span>
            <span className="mt-0.5 block truncate text-sm text-muted">
              {p.origin.name} → {p.destination.name} · {p.description} · {p.receiver.name} {p.receiver.phone}{" "}
              · {formatRwf(p.feeRwf)} · {formatDateTime(p.loggedAt, locale)}
            </span>
          </button>
          {action ? <span className="shrink-0">{action(p)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

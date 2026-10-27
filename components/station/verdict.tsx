"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatClock } from "@/shared/time";
import type { TicketCheckDTO } from "@/shared/types";

// The large answer shown after a ticket check at the desk or the bus door (SRS 2.1, 2.2): readable
// from a step away, green for go and red for stop.

export function Verdict({
  ok,
  title,
  body,
  ticket,
  children,
}: {
  ok: boolean;
  title: string;
  body?: string;
  ticket?: TicketCheckDTO["ticket"];
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <section
      role={ok ? "status" : "alert"}
      className={cn(
        "space-y-4 rounded-card border-2 p-6",
        ok ? "border-green-300 bg-success-soft" : "border-red-300 bg-error-soft",
      )}
    >
      <div className="flex items-center gap-3">
        <Icon className={cn("size-10 shrink-0", ok ? "text-success-ink" : "text-error-ink")} aria-hidden />
        <div>
          <p className={cn("text-3xl font-bold", ok ? "text-success-ink" : "text-error-ink")}>{title}</p>
          {body ? <p className="text-muted">{body}</p> : null}
        </div>
      </div>
      {ticket ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-card bg-paper p-4 sm:grid-cols-4">
          <div>
            <dt className="text-sm text-muted">{t("ticket.seat")}</dt>
            <dd className="text-4xl font-bold tabular">{ticket.seatNumber}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-sm text-muted">{t("ticket.route")}</dt>
            <dd className="text-lg font-semibold">
              {ticket.origin} → {ticket.destination}
            </dd>
            <dd className="text-sm text-muted">
              {formatDate(ticket.departureAt, locale)} · {formatClock(ticket.departureAt)} ·{" "}
              {ticket.plateNumber}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t("ticket.traveler")}</dt>
            <dd className="font-semibold">{ticket.passengerName ?? "—"}</dd>
            <dd className="text-sm text-muted tabular">{ticket.ticketCode}</dd>
          </div>
        </dl>
      ) : null}
      {children}
    </section>
  );
}

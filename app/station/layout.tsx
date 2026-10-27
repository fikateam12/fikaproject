"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Banknote, CloudOff, RefreshCw, ScanLine, Ticket, TicketCheck } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { PortalShell } from "@/components/portal/shell";
import { RoleGate } from "@/components/role-gate";
import { Alert } from "@/components/ui/feedback";
import { useAuth } from "@/lib/auth";
import { useDeskQueue } from "@/lib/desk-offline";
import { useT } from "@/lib/i18n";

// Station Desk Agent portal (SRS 2.1): built for desktops and tablets, keyboard first, and able to
// keep selling for cash while offline (SRS 3.5).

function QueueBanner() {
  const t = useT();
  const queryClient = useQueryClient();
  const { online, queued, syncing } = useDeskQueue((result) => {
    if (result.sent) toast.success(t("desk.synced", { count: result.sent }));
    if (result.conflicts.length) toast.warning(t("desk.conflict"), { duration: 15_000 });
    for (const problem of result.problems) {
      toast.error(t("desk.syncProblem", { message: problem.message }), { duration: 15_000 });
    }
    void queryClient.invalidateQueries({ queryKey: ["desk"] });
  });
  if (online && queued === 0) return null;
  return (
    <output
      className={
        online
          ? "flex items-center gap-2 border-b border-amber-200 bg-warning-soft px-4 py-2 text-sm sm:px-6 lg:px-10"
          : "flex items-center gap-2 border-b border-red-200 bg-error-soft px-4 py-2 text-sm sm:px-6 lg:px-10"
      }
    >
      {online ? <RefreshCw className="size-4" aria-hidden /> : <CloudOff className="size-4" aria-hidden />}
      <span className="font-medium">{online ? (syncing ? t("desk.syncing") : "") : t("desk.offline")}</span>
      {queued ? <span className="text-muted">{t("desk.queued", { count: queued })}</span> : null}
    </output>
  );
}

function StationFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const { user } = useAuth();
  const items = [
    { href: "/station", label: t("desk.nav.sell"), icon: Ticket },
    { href: "/station/collect", label: t("desk.nav.collect"), icon: TicketCheck },
    { href: "/station/board", label: t("desk.nav.board"), icon: ScanLine },
    { href: "/station/cash", label: t("desk.nav.cash"), icon: Banknote },
  ];
  return (
    <PortalShell
      brandLabel={t("portal.stationName")}
      root="/station"
      items={items}
      orgName={user?.company?.name ?? "FIKA"}
      orgSubtitle={user?.station?.name ?? undefined}
      banner={<QueueBanner />}
    >
      {user?.station ? children : <Alert tone="warning" title={t("desk.noStation")} />}
    </PortalShell>
  );
}

export default function StationLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate roles={["station_agent"]}>
      <StationFrame>{children}</StationFrame>
    </RoleGate>
  );
}

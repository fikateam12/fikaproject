"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Banknote, CloudOff, Package, RefreshCw, ScanLine, Ticket, TicketCheck } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { toast } from "sonner";
import { ParcelDeskProvider } from "@/components/parcels/desk-sync";
import { PortalShell } from "@/components/portal/shell";
import { RoleGate } from "@/components/role-gate";
import { Alert } from "@/components/ui/feedback";
import { useAuth } from "@/lib/auth";
import { useDeskQueue } from "@/lib/desk-offline";
import { useT } from "@/lib/i18n";
import type { Scope } from "@/shared/permissions";

// Station Desk Agent portal (SRS 2.1): built for desktops and tablets, keyboard first, and able to
// keep selling for cash (SRS 3.5) and handling parcels (SRS 6.2.3 B) while offline.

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
  const router = useRouter();
  const pathname = usePathname() ?? "/station";
  // An agency can switch parts of the desk off for one person (SRS 2.1): the menu shows what is left.
  const may = (scope: Scope) => !!user?.scopes.includes(scope);
  const items = [
    { href: "/station", label: t("desk.nav.sell"), icon: Ticket, show: may("tickets.cash") },
    { href: "/station/collect", label: t("desk.nav.collect"), icon: TicketCheck, show: may("tickets.cash") },
    { href: "/station/board", label: t("desk.nav.board"), icon: ScanLine, show: may("boarding.verify") },
    { href: "/station/parcels", label: t("parcels.nav"), icon: Package, show: may("parcels.custody") },
    { href: "/station/cash", label: t("desk.nav.cash"), icon: Banknote, show: true },
  ].filter((item) => item.show);
  // The desk opens on selling; someone who doesn't sell starts on their first page instead.
  const start = items[0]?.href ?? "/station/cash";
  useEffect(() => {
    if (user && pathname === "/station" && start !== "/station") router.replace(start);
  }, [user, pathname, start, router]);
  return (
    <PortalShell
      brandLabel={t("portal.stationName")}
      root="/station"
      items={items}
      orgName={user?.company?.name ?? "FIKA"}
      orgSubtitle={user?.station?.name ?? undefined}
      banner={<QueueBanner />}
    >
      {user?.station ? (
        <ParcelDeskProvider enabled={may("parcels.custody")}>{children}</ParcelDeskProvider>
      ) : (
        <Alert tone="warning" title={t("desk.noStation")} />
      )}
    </PortalShell>
  );
}

/** The desk's service worker keeps its pages for offline use (SRS 6.2.3 B); production only. */
function useDeskServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/station-sw.js", { scope: "/station" }).catch(() => {
      // Not available (plain HTTP, private window): the desk still works online and with its queues.
    });
  }, []);
}

export default function StationLayout({ children }: { children: ReactNode }) {
  useDeskServiceWorker();
  return (
    <RoleGate roles={["station_agent"]}>
      <StationFrame>{children}</StationFrame>
    </RoleGate>
  );
}

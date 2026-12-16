"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, Wifi } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/feedback";
import { useT } from "@/lib/i18n";
import { useParcelDesk } from "@/lib/parcel-offline";

// One sync loop for the whole station portal: the parcel queue is sent from whichever page the agent
// is on, and every page shows the same connection badge (SRS 6.3.3 A "Offline Status Indicator").

const ParcelDeskContext = createContext<ReturnType<typeof useParcelDesk> | null>(null);

/** `enabled` is false for a desk operator without parcel rights: the parcel upkeep then stays off. */
export function ParcelDeskProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const t = useT();
  const queryClient = useQueryClient();
  const desk = useParcelDesk(({ results, items }) => {
    const applied = results.filter((r) => r.status === "applied").length;
    if (applied) toast.success(t("parcels.synced", { count: applied }));
    for (const r of results) {
      if (r.status === "conflict") {
        const item = items.find((i) => i.clientId === r.clientId);
        toast.warning(t("parcels.syncConflict", { code: r.parcel?.code ?? item?.code ?? "" }), {
          duration: 15_000,
        });
      }
      if (r.status === "rejected") {
        toast.error(t("parcels.syncRejected", { reason: t(`errors.${r.reason}`) }), { duration: 15_000 });
      }
    }
    void queryClient.invalidateQueries({ queryKey: ["parcels"] });
    void queryClient.invalidateQueries({ queryKey: ["desk"] });
  }, enabled);
  return <ParcelDeskContext.Provider value={desk}>{children}</ParcelDeskContext.Provider>;
}

export function useParcelDeskState() {
  const desk = useContext(ParcelDeskContext);
  if (!desk) throw new Error("useParcelDeskState needs ParcelDeskProvider");
  return desk;
}

/** ONLINE (green) or OFFLINE (amber), with what waits to be synced. */
export function ParcelSyncBadge() {
  const t = useT();
  const { online, pending, syncing } = useParcelDeskState();
  return (
    <span className="inline-flex flex-wrap items-center gap-2" aria-live="polite">
      <Badge tone={online ? "success" : "warning"} className="gap-1.5">
        {online ? <Wifi className="size-3.5" aria-hidden /> : <CloudOff className="size-3.5" aria-hidden />}
        {online ? t("parcels.online") : t("parcels.offline")}
      </Badge>
      {pending ? (
        <span className="text-sm text-muted">
          {syncing ? t("parcels.syncing") : t("parcels.pendingSync", { count: pending })}
        </span>
      ) : null}
    </span>
  );
}

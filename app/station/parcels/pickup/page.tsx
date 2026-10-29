"use client";

import { ParcelSyncBadge } from "@/components/parcels/desk-sync";
import { HandoverPanel } from "@/components/parcels/handover-panel";
import { PageHeader } from "@/components/ui/card";
import { useT } from "@/lib/i18n";

// Destination desk handover (SRS 6.2.1 stage 5), online or from the cached manifest (6.2.2 B).

export default function ParcelPickupPage() {
  const t = useT();
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("parcels.pickup.title")}
        subtitle={t("parcels.pickup.subtitle")}
        actions={<ParcelSyncBadge />}
      />
      <HandoverPanel offlineCapable />
    </div>
  );
}

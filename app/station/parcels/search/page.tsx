"use client";

import { useState } from "react";
import { ParcelSyncBadge } from "@/components/parcels/desk-sync";
import { ParcelLookup } from "@/components/parcels/parcel-lookup";
import { PrintArea, type PrintJob } from "@/components/station/print";
import { PageHeader } from "@/components/ui/card";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

// Lost receipt recovery at the desk (SRS 6.2.2 A).

export default function ParcelSearchPage() {
  const t = useT();
  const { user } = useAuth();
  const [job, setJob] = useState<PrintJob | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("parcels.search.title")}
        subtitle={t("parcels.search.subtitle")}
        actions={<ParcelSyncBadge />}
      />
      <ParcelLookup
        mode="desk"
        stationId={user?.station?.id ?? null}
        onPrint={(parcel) => setJob({ kind: "parcel", parcel, id: Date.now() })}
      />
      <PrintArea job={job} />
    </div>
  );
}

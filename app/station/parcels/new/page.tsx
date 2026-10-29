"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ParcelSyncBadge } from "@/components/parcels/desk-sync";
import { type LoggedParcel, ParcelForm } from "@/components/parcels/parcel-form";
import { printableOfQueued, printableOfReceipt, ReceiptPanel } from "@/components/parcels/receipt-panel";
import { PrintArea, type PrintableParcel, type PrintJob } from "@/components/station/print";
import { PageHeader } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import type { ParcelDeskSummaryDTO } from "@/shared/types";

// Logging a parcel at the origin desk (SRS 6.2.1 stages 1–4): the form, then the receipt printed
// straight away, with the WhatsApp and link options on screen.

export default function LogParcelPage() {
  const t = useT();
  const { user } = useAuth();
  const summary = useQuery({
    queryKey: ["parcels", "summary"],
    queryFn: () => apiFetch<ParcelDeskSummaryDTO>("/desk/parcels/summary"),
  });
  const [logged, setLogged] = useState<{ result: LoggedParcel; printable: PrintableParcel } | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);
  const print = (parcel: PrintableParcel) => setJob({ kind: "parcel", parcel, id: Date.now() });

  const onLogged = (result: LoggedParcel) => {
    const printable =
      result.kind === "online"
        ? printableOfReceipt(result.receipt)
        : printableOfQueued(result.parcel, {
            companyName: user?.company?.name ?? "",
            origin: user?.station?.name ?? "",
            agentName: user?.name ?? null,
          });
    setLogged({ result, printable });
    print(printable);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("parcels.form.title")}
        subtitle={t("parcels.form.subtitle")}
        actions={<ParcelSyncBadge />}
      />
      {logged ? (
        <ReceiptPanel
          printable={logged.printable}
          receipt={logged.result.kind === "online" ? logged.result.receipt : undefined}
          onPrint={() => print(logged.printable)}
          onAnother={() => setLogged(null)}
        />
      ) : (
        <ParcelForm
          stationId={user?.station?.id ?? null}
          rates={summary.data?.rates ?? []}
          deskClosed={summary.data?.deskClosed}
          onLogged={onLogged}
        />
      )}
      <PrintArea job={job} />
    </div>
  );
}

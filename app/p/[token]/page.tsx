"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { Logo } from "@/components/brand";
import { CompanyLogo } from "@/components/company-logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { StatusBadge } from "@/components/status";
import { Card, CardBody } from "@/components/ui/card";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatRwf } from "@/shared/money";
import type { ParcelPublicReceiptDTO } from "@/shared/types";

// The digital parcel receipt (SRS 6.2.1 stage 4), opened from the WhatsApp message, the link or the
// QR code the desk shared. No sign-in: the link itself, signed by FIKA, is the key. The pickup code
// shows until the parcel is collected.

export default function ParcelReceiptPage() {
  const { t, locale } = useI18n();
  const { token } = useParams<{ token: string }>() ?? { token: "" };
  const receipt = useQuery({
    queryKey: ["parcel-receipt", token],
    queryFn: () => apiFetch<ParcelPublicReceiptDTO>(`/parcels/receipt/${encodeURIComponent(token)}`),
    retry: false,
  });
  const r = receipt.data;
  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-8">
      <div className="flex items-center justify-between gap-3">
        <Logo />
        <LanguageSwitcher />
      </div>
      <h1 className="text-2xl font-bold">{t("parcels.publicReceipt.title")}</h1>
      {receipt.isLoading ? <PageLoader /> : null}
      {receipt.isError ? <Alert tone="error" title={t("parcels.publicReceipt.notFound")} /> : null}
      {r ? (
        <Card>
          <CardBody className="space-y-5">
            <div className="flex items-center gap-3">
              <CompanyLogo name={r.company.name} url={r.company.logoUrl} size={40} />
              <div>
                <p className="font-semibold">{r.company.name}</p>
                <p className="text-sm text-muted">
                  {r.origin.name} → {r.destination.name}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-2xl font-bold">{r.code}</span>
              <StatusBadge kind="parcel" status={r.status} />
            </div>
            {r.pickupCode ? (
              <div>
                <p className="text-sm text-muted">{t("parcels.receipt.pickupCode")}</p>
                <p className="w-fit rounded-input border-[3px] border-error px-3 font-mono text-4xl font-bold tracking-[0.2em]">
                  {r.pickupCode}
                </p>
                <p className="mt-1 text-sm">
                  {t("parcels.publicReceipt.showCode", { station: r.destination.name })}
                </p>
              </div>
            ) : (
              <Alert tone="success" title={t("parcels.publicReceipt.collected")} />
            )}
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted">{t("parcels.print.sender")}</dt>
                <dd>{r.senderName}</dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.print.receiver")}</dt>
                <dd>
                  {r.receiverName} · {r.receiverPhone}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.print.contents")}</dt>
                <dd>{r.description}</dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.print.fee")}</dt>
                <dd>
                  {formatRwf(r.feeRwf)} · {t(`parcels.payment.${r.paymentMethod}`)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("parcels.track.sent")}</dt>
                <dd>{formatDateTime(r.loggedAt, locale)}</dd>
              </div>
              {r.deliveredAt ? (
                <div>
                  <dt className="text-muted">{t("parcels.track.collected")}</dt>
                  <dd>{formatDateTime(r.deliveredAt, locale)}</dd>
                </div>
              ) : null}
            </dl>
          </CardBody>
        </Card>
      ) : null}
    </main>
  );
}

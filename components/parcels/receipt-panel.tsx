"use client";

import { Copy, MessageCircle, Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import type { PrintableParcel } from "@/components/station/print";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { useT } from "@/lib/i18n";
import type { QueuedParcel } from "@/lib/parcel-offline";
import { formatRwf } from "@/shared/money";
import type { ParcelReceiptDTO } from "@/shared/types";

// The success view after logging a parcel or reissuing its receipt (SRS 6.2.1 stage 4, 6.2.2 A):
// the parcel ID and pickup code, the thermal print, and the digital receipt by WhatsApp, link or QR.

export function printableOfReceipt(receipt: ParcelReceiptDTO): PrintableParcel {
  const p = receipt.parcel;
  return {
    code: p.code,
    pickupCode: receipt.pickupCode,
    companyName: p.company.name,
    companyLogoUrl: p.company.logoUrl,
    origin: p.origin.name,
    destination: p.destination.name,
    senderName: p.sender.name,
    senderPhone: p.sender.phone,
    receiverName: p.receiver.name,
    receiverPhone: p.receiver.phone,
    description: p.description,
    feeRwf: p.feeRwf,
    paymentMethod: p.paymentMethod,
    loggedAt: p.loggedAt,
    agentName: p.loggedBy.name,
    duplicate: receipt.duplicate,
    offline: false,
    receiptUrl: receipt.receiptUrl,
  };
}

export function printableOfQueued(
  parcel: QueuedParcel,
  ctx: { companyName: string; origin: string; agentName: string | null },
): PrintableParcel {
  return {
    code: parcel.code,
    pickupCode: parcel.pickupCode,
    companyName: ctx.companyName,
    companyLogoUrl: null,
    origin: ctx.origin,
    destination: parcel.destinationName,
    senderName: parcel.senderName,
    senderPhone: parcel.senderPhone,
    receiverName: parcel.receiverName,
    receiverPhone: parcel.receiverPhone,
    description: parcel.description,
    feeRwf: parcel.feeRwf,
    paymentMethod: parcel.paymentMethod,
    loggedAt: parcel.recordedAt,
    agentName: ctx.agentName,
    duplicate: false,
    offline: true,
    receiptUrl: null,
  };
}

export function ReceiptPanel({
  printable,
  receipt,
  onPrint,
  onAnother,
}: {
  printable: PrintableParcel;
  /** The online receipt, with its sharing links; absent for a parcel logged offline. */
  receipt?: ParcelReceiptDTO;
  /** Absent where nothing is printed (FIKA). */
  onPrint?: () => void;
  onAnother?: () => void;
}) {
  const t = useT();
  const copy = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(receipt.receiptUrl);
      toast.success(t("parcels.receipt.linkCopied"));
    } catch {
      window.prompt(t("parcels.receipt.copyLink"), receipt.receiptUrl);
    }
  };
  return (
    <Card>
      <CardBody className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-4">
            <p className="text-lg font-semibold">
              {printable.duplicate ? t("parcels.receipt.duplicateTitle") : t("parcels.receipt.title")}
            </p>
            <div>
              <p className="text-sm text-muted">{t("parcels.receipt.parcelId")}</p>
              <p className="font-mono text-2xl font-bold">{printable.code}</p>
            </div>
            <div>
              <p className="text-sm text-muted">{t("parcels.receipt.pickupCode")}</p>
              <p className="w-fit rounded-input border-[3px] border-error px-3 font-mono text-4xl font-bold tracking-[0.2em]">
                {printable.pickupCode}
              </p>
              <p className="mt-1 text-sm text-error-ink">{t("parcels.receipt.highlight")}</p>
            </div>
            <p className="text-sm text-muted">
              {printable.origin} → {printable.destination} · {printable.description} ·{" "}
              {formatRwf(printable.feeRwf)} ({t(`parcels.payment.${printable.paymentMethod}`)})
            </p>
          </div>
          {receipt ? (
            <div className="flex flex-col items-center gap-2">
              <QRCodeSVG value={receipt.receiptUrl} size={140} level="M" />
              <p className="max-w-[160px] text-center text-xs text-muted">{t("parcels.receipt.scan")}</p>
            </div>
          ) : null}
        </div>
        {printable.offline ? (
          <Alert tone="warning" title={t("parcels.receipt.queued")}>
            {t("parcels.receipt.queuedBody")}
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {onPrint ? (
            <Button onClick={onPrint} size="lg">
              <Printer aria-hidden />
              {printable.duplicate ? t("parcels.receipt.reprint") : t("parcels.receipt.print")}
            </Button>
          ) : null}
          {receipt ? (
            <>
              <ButtonLink
                href={receipt.whatsapp.sender}
                target="_blank"
                rel="noreferrer"
                variant="outline"
                size="lg"
              >
                <MessageCircle aria-hidden />
                {t("parcels.receipt.whatsappSender")}
              </ButtonLink>
              <ButtonLink
                href={receipt.whatsapp.receiver}
                target="_blank"
                rel="noreferrer"
                variant="outline"
                size="lg"
              >
                <MessageCircle aria-hidden />
                {t("parcels.receipt.whatsappReceiver")}
              </ButtonLink>
              <Button variant="ghost" size="lg" onClick={() => void copy()}>
                <Copy aria-hidden />
                {t("parcels.receipt.copyLink")}
              </Button>
            </>
          ) : null}
          {onAnother ? (
            <Button variant="secondary" size="lg" onClick={onAnother}>
              {t("parcels.receipt.another")}
            </Button>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}

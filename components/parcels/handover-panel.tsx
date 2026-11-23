"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Field, Input, PhoneInput } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { handOverOffline } from "@/lib/parcel-offline";
import { normalizeRwPhone } from "@/shared/money";
import type { ParcelDTO } from "@/shared/types";

// Destination desk handover (SRS 6.2.1 stage 5): the receiver gives their phone number and the
// 6-digit pickup code. Online the API checks it; at a station desk that is offline, the code is
// checked against the bus park's parcels cached on the device and the handover synced later (6.2.2 B).

type Outcome =
  | { kind: "online"; parcel: ParcelDTO }
  | { kind: "offline"; code: string; description: string; receiverName: string };

export function HandoverPanel({ offlineCapable }: { offlineCapable: boolean }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const receiverPhone = normalizeRwPhone(phone);

  const verify = useMutation({
    mutationFn: async (): Promise<Outcome> => {
      try {
        const parcel = await apiFetch<ParcelDTO>("/desk/parcels/handover", {
          method: "POST",
          body: { receiverPhone, pickupCode: code },
        });
        return { kind: "online", parcel };
      } catch (err) {
        if (!(offlineCapable && err instanceof ApiError && err.code === "NETWORK")) throw err;
        const check = await handOverOffline(receiverPhone as string, code);
        if (check.status === "no_cache") throw new Error(t("parcels.pickup.noCache"));
        if (check.status === "invalid") throw new Error(t("parcels.pickup.invalid"));
        return {
          kind: "offline",
          code: check.parcel.code,
          description: check.parcel.description,
          receiverName: check.parcel.receiverName,
        };
      }
    },
    onSuccess: (result) => {
      setOutcome(result);
      setError(null);
      setPhone("");
      setCode("");
      void queryClient.invalidateQueries({ queryKey: ["parcels"] });
    },
    onError: (err) => {
      setOutcome(null);
      setError(err instanceof ApiError ? errorMessage(err, t) : (err as Error).message);
    },
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <form
            className="grid gap-4 sm:grid-cols-[1fr_200px_auto] sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              if (receiverPhone && /^\d{6}$/.test(code)) verify.mutate();
            }}
          >
            <Field label={t("parcels.pickup.phone")}>
              {(p) => (
                <PhoneInput {...p} value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
              )}
            </Field>
            <Field label={t("parcels.pickup.code")}>
              {(p) => (
                <Input
                  placeholder={t("placeholders.pickupCode")}
                  {...p}
                  inputMode="numeric"
                  autoComplete="off"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="font-mono text-lg tracking-[0.3em]"
                />
              )}
            </Field>
            <Button
              type="submit"
              size="lg"
              disabled={!receiverPhone || code.length !== 6 || verify.isPending}
              loading={verify.isPending}
            >
              {t("parcels.pickup.verify")}
            </Button>
          </form>
        </CardBody>
      </Card>
      {error ? <Alert tone="error" title={error} /> : null}
      {outcome?.kind === "online" ? (
        <Alert tone="success" title={t("parcels.pickup.done")}>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="size-4" aria-hidden />
            {t("parcels.pickup.doneBody", {
              code: outcome.parcel.code,
              description: outcome.parcel.description,
              name: outcome.parcel.receiver.name,
            })}
          </span>
        </Alert>
      ) : null}
      {outcome?.kind === "offline" ? (
        <Alert tone="warning" title={t("parcels.pickup.offlineDone")}>
          <p>
            {t("parcels.pickup.doneBody", {
              code: outcome.code,
              description: outcome.description,
              name: outcome.receiverName,
            })}
          </p>
          <p>{t("parcels.pickup.offlineDoneBody")}</p>
        </Alert>
      ) : null}
    </div>
  );
}

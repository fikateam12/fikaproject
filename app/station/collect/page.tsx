"use client";

import { useMutation } from "@tanstack/react-query";
import { Printer, Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { PrintArea, type PrintJob, ticketOfCheck } from "@/components/station/print";
import { Verdict } from "@/components/station/verdict";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import type { TicketCheckDTO } from "@/shared/types";

// Collecting a ticket bought by Mobile Money or USSD (SRS 2.1, 4.4): the cashier types the
// validation code from the passenger's SMS and prints the paper ticket. Printing marks the ticket
// as redeemed, so the same code can't be printed twice.

export default function CollectPage() {
  const { t } = useI18n();
  const codeId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<TicketCheckDTO | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);

  const check = useMutation({
    mutationFn: (input: { code: string; redeem: boolean }) =>
      apiFetch<TicketCheckDTO>("/tickets/check", { method: "POST", body: input }),
    onSuccess: (data) => {
      setResult(data);
      if (data.redeemed && data.ticket) {
        setJob({ id: Date.now(), kind: "tickets", tickets: [ticketOfCheck(data.ticket)] });
        toast.success(t("desk.collect.printed"));
        setCode("");
        inputRef.current?.focus();
      }
    },
  });

  const find = () => {
    const value = code.trim();
    if (value.length < 4) return;
    setResult(null);
    check.mutate({ code: value, redeem: false });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t("desk.collect.title")} subtitle={t("desk.collect.subtitle")} />
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          find();
        }}
      >
        <div className="flex-1 space-y-1.5">
          <Label htmlFor={codeId}>{t("desk.collect.code")}</Label>
          <Input
            id={codeId}
            ref={inputRef}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="89A2B"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            className="h-14 text-2xl font-semibold tracking-widest tabular"
          />
        </div>
        <Button type="submit" size="xl" loading={check.isPending && !check.variables?.redeem}>
          <Search aria-hidden />
          {t("desk.collect.find")}
        </Button>
      </form>

      {check.isError ? <Alert tone="error" title={errorMessage(check.error, t)} /> : null}

      {result ? (
        result.redeemed ? (
          <Verdict ok title={t("desk.collect.printed")} ticket={result.ticket} />
        ) : result.result === "valid" ? (
          <Verdict ok title={t("desk.collect.valid")} ticket={result.ticket}>
            <Button
              size="xl"
              block
              loading={check.isPending && check.variables?.redeem}
              onClick={() => result.ticket && check.mutate({ code: result.ticket.ticketCode, redeem: true })}
            >
              <Printer aria-hidden />
              {t("desk.collect.print")}
            </Button>
          </Verdict>
        ) : (
          <Verdict
            ok={false}
            title={t(`desk.results.${result.result}`)}
            body={t(`desk.results.${result.result}Body`)}
            ticket={result.ticket}
          />
        )
      ) : null}
      <PrintArea job={job} />
    </div>
  );
}

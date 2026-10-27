"use client";

import { useMutation } from "@tanstack/react-query";
import { ScanLine } from "lucide-react";
import { useId, useState } from "react";
import { QrScanner } from "@/components/station/qr-scanner";
import { Verdict } from "@/components/station/verdict";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { formatClock } from "@/shared/time";
import type { BoardingDTO } from "@/shared/types";

// Boarding at the bus door (SRS 2.2, 4.4): scan the QR code or type the ticket code. A ticket
// boards once; a second scan shows when it was used.

export default function BoardPage() {
  const { t } = useI18n();
  const codeId = useId();
  const [code, setCode] = useState("");
  const [result, setResult] = useState<BoardingDTO | null>(null);

  const board = useMutation({
    mutationFn: (value: string) =>
      apiFetch<BoardingDTO>("/tickets/board", { method: "POST", body: { code: value } }),
    onSuccess: (data) => {
      setResult(data);
      setCode("");
    },
  });

  const run = (value: string) => {
    if (value.trim().length < 4 || board.isPending) return;
    setResult(null);
    board.mutate(value.trim());
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t("desk.board.title")} subtitle={t("desk.board.subtitle")} />
      <div className="grid gap-6 md:grid-cols-2">
        <QrScanner paused={board.isPending} onDetect={run} />
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(code);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={codeId}>{t("desk.board.code")}</Label>
            <Input
              id={codeId}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="FK-89A2B"
              autoComplete="off"
              spellCheck={false}
              className="h-14 text-2xl font-semibold tracking-widest tabular"
            />
          </div>
          <Button type="submit" size="xl" block loading={board.isPending}>
            <ScanLine aria-hidden />
            {t("desk.board.check")}
          </Button>
        </form>
      </div>

      {board.isError ? <Alert tone="error" title={errorMessage(board.error, t)} /> : null}

      {result ? (
        result.result === "boarded" ? (
          <Verdict ok title={t("desk.board.boarded")} ticket={result.ticket} />
        ) : (
          <Verdict
            ok={false}
            title={t(`desk.results.${result.result}`)}
            body={
              result.result === "already_boarded" && result.boardedAt
                ? t("desk.board.boardedAt", { time: formatClock(result.boardedAt) })
                : t(`desk.results.${result.result}Body`)
            }
            ticket={result.ticket}
          />
        )
      ) : null}
    </div>
  );
}

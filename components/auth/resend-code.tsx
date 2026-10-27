"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";

/** "Resend in 42s", then a resend button once the API allows another SMS code. */
export function ResendCode({
  resendAt,
  onResend,
  pending,
  error,
}: {
  resendAt: number;
  onResend: () => void;
  pending: boolean;
  error: unknown;
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((resendAt - now) / 1000));

  return (
    <div className="mt-6 text-center text-sm">
      {seconds > 0 ? (
        <span className="text-muted">{t("auth.resendIn", { seconds })}</span>
      ) : (
        <Button variant="link" onClick={onResend} loading={pending}>
          {t("auth.resend")}
        </Button>
      )}
      {error ? (
        <p className="mt-2 text-error-ink" role="alert">
          {errorMessage(error, t)}
        </p>
      ) : null}
    </div>
  );
}

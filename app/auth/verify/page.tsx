"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ResendCode } from "@/components/auth/resend-code";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { type CodeFlow, clearCodeFlow, readCodeFlow, saveCodeFlow } from "@/lib/code-flow";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole } from "@/lib/utils";
import type { AuthResponse, CodeSentResponse } from "@/shared/types";

/** Confirms a new passenger's phone number with the SMS code, which also signs them in. */
export default function VerifyPage() {
  const t = useT();
  const router = useRouter();
  const { signIn } = useAuth();
  const [flow, setFlow] = useState<CodeFlow | null>(null);
  const [code, setCode] = useState("");

  useEffect(() => {
    const saved = readCodeFlow("register");
    if (saved) setFlow(saved);
    else router.replace("/auth/register");
  }, [router]);

  const verify = useMutation({
    mutationFn: (value: string) =>
      apiFetch<AuthResponse>("/auth/verify", { method: "POST", body: { phone: flow?.phone, code: value } }),
    onSuccess: (res) => {
      clearCodeFlow();
      signIn(res);
      router.replace(flow?.next ?? homeForRole(res.account.role));
    },
    onError: () => setCode(""),
  });

  const resend = useMutation({
    mutationFn: () =>
      apiFetch<CodeSentResponse>("/auth/register/resend", { method: "POST", body: { phone: flow?.phone } }),
    onSuccess: (res) => {
      if (!flow) return;
      const updated = { ...flow, destination: res.destination, resendAt: Date.now() + res.resendIn * 1000 };
      saveCodeFlow(updated);
      setFlow(updated);
      verify.reset();
    },
  });

  if (!flow) return null;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.verifyTitle")}</h1>
      <p className="mt-2 text-[15px] text-muted">
        {t("auth.verifySubtitle", { destination: flow.destination })}{" "}
        <button
          type="button"
          className="font-semibold text-ink underline underline-offset-4"
          onClick={() => router.replace("/auth/register")}
        >
          {t("auth.changeDestination")}
        </button>
      </p>

      <form
        className="mt-8 space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6) verify.mutate(code);
        }}
      >
        <OtpInput
          value={code}
          label={t("auth.codeLabel")}
          autoFocus
          disabled={verify.isPending}
          onChange={(value) => {
            setCode(value);
            if (value.length === 6) verify.mutate(value);
          }}
        />
        {verify.error ? (
          <p className="text-sm text-error-ink" role="alert">
            {errorMessage(verify.error, t)}
          </p>
        ) : null}
        <Button type="submit" size="xl" block loading={verify.isPending} disabled={code.length !== 6}>
          {t("auth.verify")}
        </Button>
      </form>

      <ResendCode
        resendAt={flow.resendAt}
        onResend={() => resend.mutate()}
        pending={resend.isPending}
        error={resend.error}
      />
    </div>
  );
}

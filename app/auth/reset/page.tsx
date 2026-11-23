"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ResendCode } from "@/components/auth/resend-code";
import { Button } from "@/components/ui/button";
import { Field, Input, OtpInput } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { type CodeFlow, clearCodeFlow, readCodeFlow, saveCodeFlow } from "@/lib/code-flow";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole } from "@/lib/utils";
import type { AuthResponse, CodeSentResponse } from "@/shared/types";

/** Sets a new password with the code texted by /auth/forgot, then signs the passenger in. */
export default function ResetPasswordPage() {
  const t = useT();
  const router = useRouter();
  const { signIn } = useAuth();
  const [flow, setFlow] = useState<CodeFlow | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    const saved = readCodeFlow("reset");
    if (saved) setFlow(saved);
    else router.replace("/auth/forgot");
  }, [router]);

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<AuthResponse>("/auth/password/reset", {
        method: "POST",
        body: { phone: flow?.phone, code, password },
      }),
    onSuccess: (res) => {
      clearCodeFlow();
      signIn(res);
      router.replace(homeForRole(res.account.role));
    },
  });

  const resend = useMutation({
    mutationFn: () =>
      apiFetch<CodeSentResponse>("/auth/password/forgot", { method: "POST", body: { phone: flow?.phone } }),
    onSuccess: (res) => {
      if (!flow) return;
      const updated = { ...flow, destination: res.destination, resendAt: Date.now() + res.resendIn * 1000 };
      saveCodeFlow(updated);
      setFlow(updated);
      setCode("");
      submit.reset();
    },
  });

  if (!flow) return null;
  const passwordError = hasFieldError(submit.error, "password") ? t("auth.passwordHint") : undefined;
  const codeError = submit.error && !passwordError ? errorMessage(submit.error, t) : undefined;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.resetTitle")}</h1>
      <p className="mt-2 text-[15px] text-muted">
        {t("auth.resetSubtitle", { destination: flow.destination })}
      </p>

      <form
        className="mt-8 space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <div className="space-y-2">
          <OtpInput value={code} label={t("auth.codeLabel")} autoFocus onChange={setCode} />
          {codeError ? (
            <p className="text-sm text-error-ink" role="alert">
              {codeError}
            </p>
          ) : null}
        </div>
        <Field label={t("auth.newPasswordLabel")} hint={t("auth.passwordHint")} error={passwordError}>
          {(p) => (
            <Input
              placeholder={t("placeholders.newPassword")}
              {...p}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          size="xl"
          block
          loading={submit.isPending}
          disabled={code.length !== 6 || password.length < 8}
        >
          {t("auth.resetPassword")}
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

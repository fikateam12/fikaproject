"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ResendCode } from "@/components/auth/resend-code";
import { Button } from "@/components/ui/button";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, OtpInput, PhoneInput } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole, safeNextPath } from "@/lib/utils";
import { normalizeRwPhone } from "@/shared/money";
import type { AuthResponse, CodeSentResponse } from "@/shared/types";

/**
 * After "Continue with Google", the first time only: the person confirms their phone number by SMS
 * code. The Google account then joins the FIKA account of that number, or a new one is opened.
 */
function GoogleFinish() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams() ?? new URLSearchParams();
  const next = safeNextPath(params.get("next"));
  const { signIn } = useAuth();
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<{ phone: string; destination: string; resendAt: number } | null>(null);
  const [code, setCode] = useState("");

  const pending = useQuery({
    queryKey: ["google-pending"],
    queryFn: () => apiFetch<{ name: string | null; email: string | null }>("/auth/google/pending"),
    retry: false,
  });

  const sendCode = useMutation({
    mutationFn: (value: string) =>
      apiFetch<CodeSentResponse>("/auth/google/phone", { method: "POST", body: { phone: value } }),
    onSuccess: (res, value) => {
      setSent({
        phone: normalizeRwPhone(value) ?? value,
        destination: res.destination,
        resendAt: Date.now() + res.resendIn * 1000,
      });
      setCode("");
    },
  });

  const verify = useMutation({
    mutationFn: (value: string) =>
      apiFetch<AuthResponse>("/auth/google/verify", {
        method: "POST",
        body: { phone: sent?.phone, code: value },
      }),
    onSuccess: (res) => {
      signIn(res);
      router.replace(next ?? homeForRole(res.account.role));
    },
    onError: () => setCode(""),
  });

  if (pending.isLoading) return <PageLoader />;
  if (pending.isError) {
    return (
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{t("auth.loginTitle")}</h1>
        <Alert tone="error" className="mt-6" title={t("errors.GOOGLE_SESSION_EXPIRED")} />
        <p className="mt-6 text-center text-[15px]">
          <Link href="/auth/login" className="font-semibold underline underline-offset-4">
            {t("auth.signIn")}
          </Link>
        </p>
      </div>
    );
  }

  const google = pending.data;
  const phoneError = sendCode.error
    ? hasFieldError(sendCode.error, "phone")
      ? t("errors.PHONE_INVALID")
      : errorMessage(sendCode.error, t)
    : undefined;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.googleTitle")}</h1>
      {google?.name || google?.email ? (
        <p className="mt-2 text-[15px] text-muted">
          {[google.name, google.email].filter(Boolean).join(" · ")}
        </p>
      ) : null}

      {!sent ? (
        <form
          className="mt-8 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            sendCode.mutate(phone);
          }}
        >
          <p className="text-[15px]">{t("auth.googleSubtitle")}</p>
          <Field label={t("auth.phoneLabel")} error={phoneError}>
            {(p) => (
              <PhoneInput
                {...p}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ""))}
                placeholder={t("auth.phonePlaceholder")}
                autoFocus
                className="h-13"
              />
            )}
          </Field>
          <Button
            type="submit"
            size="xl"
            block
            loading={sendCode.isPending}
            disabled={phone.replace(/\D/g, "").length < 9}
          >
            {t("auth.sendCode")}
          </Button>
        </form>
      ) : (
        <>
          <p className="mt-6 text-[15px] text-muted">
            {t("auth.verifySubtitle", { destination: sent.destination })}{" "}
            <button
              type="button"
              className="font-semibold text-ink underline underline-offset-4"
              onClick={() => {
                setSent(null);
                verify.reset();
              }}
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
            resendAt={sent.resendAt}
            onResend={() => sendCode.mutate(sent.phone)}
            pending={sendCode.isPending}
            error={sendCode.error}
          />
        </>
      )}
    </div>
  );
}

export default function GoogleFinishPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <GoogleFinish />
    </Suspense>
  );
}

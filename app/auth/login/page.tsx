"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { GoogleSignIn } from "@/components/auth/google-button";
import { SignedInNotice } from "@/components/auth/signed-in-notice";
import { Button } from "@/components/ui/button";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PasswordInput } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { saveCodeFlow } from "@/lib/code-flow";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole, safeNextPath } from "@/lib/utils";
import type { AuthResponse, CodeSentResponse } from "@/shared/types";

/** Errors the Google sign-in can come back with (?error=…). */
const GOOGLE_ERRORS = [
  "GOOGLE_SIGN_IN_FAILED",
  "GOOGLE_SESSION_EXPIRED",
  "GOOGLE_NOT_CONFIGURED",
  "ACCOUNT_SUSPENDED",
] as const;

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

function Login() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams() ?? new URLSearchParams();
  const { signIn } = useAuth();
  const next = safeNextPath(params.get("next"));
  const googleError = GOOGLE_ERRORS.find((code) => code === params.get("error"));
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<AuthResponse>("/auth/login", { method: "POST", body: { account: "user", login, password } }),
    onSuccess: (res) => {
      signIn(res);
      router.replace(next ?? homeForRole(res.account.role));
    },
    onError: (err) => {
      // The number was never confirmed: the API texted a code, so finish that first.
      if (err instanceof ApiError && err.code === "PHONE_NOT_VERIFIED") {
        const sent = err.details as CodeSentResponse & { phone: string };
        saveCodeFlow({
          purpose: "register",
          phone: sent.phone,
          destination: sent.destination,
          resendAt: Date.now() + sent.resendIn * 1000,
          next,
        });
        router.push("/auth/verify");
      }
    },
  });
  const error =
    submit.error && !(submit.error instanceof ApiError && submit.error.code === "PHONE_NOT_VERIFIED")
      ? errorMessage(submit.error, t)
      : undefined;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.loginTitle")}</h1>
      <SignedInNotice next={next} />
      {googleError ? <Alert tone="error" className="mt-6" title={t(`errors.${googleError}`)} /> : null}

      <GoogleSignIn next={next} />
      <form
        className="mt-6 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label={t("auth.loginLabel")}>
          {(p) => (
            <Input
              {...p}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder={t("auth.loginPlaceholder")}
              autoComplete="username"
              autoFocus
              className="h-13"
            />
          )}
        </Field>
        <Field label={t("auth.passwordLabel")} error={error}>
          {(p) => (
            <PasswordInput
              placeholder={t("placeholders.password")}
              {...p}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-13"
            />
          )}
        </Field>
        <p className="text-right text-sm">
          <Link href="/auth/forgot" className="font-medium underline underline-offset-4">
            {t("auth.forgotPassword")}
          </Link>
        </p>
        <Button
          type="submit"
          size="xl"
          block
          loading={submit.isPending}
          disabled={login.trim().length < 3 || !password}
        >
          {t("auth.signIn")}
        </Button>
      </form>

      <p className="mt-6 text-center text-[15px] text-muted">
        {t("auth.noAccount")}{" "}
        <Link
          href={withNext("/auth/register", next)}
          className="font-semibold text-ink underline underline-offset-4"
        >
          {t("auth.createAccount")}
        </Link>
      </p>

      <p className="mt-8 text-sm text-muted">
        <Link href="/terms" className="underline underline-offset-4">
          {t("auth.agreement")}
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Login />
    </Suspense>
  );
}

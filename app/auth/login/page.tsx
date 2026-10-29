"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { saveCodeFlow } from "@/lib/code-flow";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole, safeNextPath } from "@/lib/utils";
import type { AuthResponse, CodeSentResponse } from "@/shared/types";

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

function Login() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams() ?? new URLSearchParams();
  const { user, status, signIn } = useAuth();
  const next = safeNextPath(params.get("next"));
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");

  // Already signed in: go where the person was heading.
  useEffect(() => {
    if (status === "authenticated" && user) router.replace(next ?? homeForRole(user.role));
  }, [status, user, next, router]);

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
      <p className="mt-2 text-[15px] text-muted">{t("auth.loginSubtitle")}</p>

      <form
        className="mt-8 space-y-5"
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
            <Input
              {...p}
              type="password"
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
        <Link href={withNext("/auth/staff", next)} className="underline underline-offset-4">
          {t("auth.staffLink")}
        </Link>
      </p>
      <p className="mt-3 text-sm text-muted">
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

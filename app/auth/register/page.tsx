"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PhoneInput } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { saveCodeFlow } from "@/lib/code-flow";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { safeNextPath } from "@/lib/utils";
import { normalizeRwPhone } from "@/shared/money";
import type { CodeSentResponse } from "@/shared/types";

function Register() {
  const t = useT();
  const router = useRouter();
  const next = safeNextPath(useSearchParams()?.get("next") ?? null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<CodeSentResponse>("/auth/register", {
        method: "POST",
        body: { name, phone, email: email.trim() || undefined, password },
      }),
    onSuccess: (res) => {
      saveCodeFlow({
        purpose: "register",
        phone: normalizeRwPhone(phone) ?? phone,
        destination: res.destination,
        resendAt: Date.now() + res.resendIn * 1000,
        next,
      });
      router.push("/auth/verify");
    },
  });
  const err = submit.error;
  const registered = err instanceof ApiError && err.code === "PHONE_REGISTERED";
  const fieldErrors = {
    name: hasFieldError(err, "name") ? t("errors.VALIDATION_ERROR") : undefined,
    phone: hasFieldError(err, "phone") ? t("errors.PHONE_INVALID") : undefined,
    email: hasFieldError(err, "email") ? t("errors.EMAIL_INVALID") : undefined,
    password: hasFieldError(err, "password") ? t("auth.passwordHint") : undefined,
  };
  const otherError =
    err && !registered && !Object.values(fieldErrors).some(Boolean) ? errorMessage(err, t) : null;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.registerTitle")}</h1>
      <p className="mt-2 text-[15px] text-muted">{t("auth.registerSubtitle")}</p>

      {registered ? (
        <Alert tone="info" className="mt-6" title={t("errors.PHONE_REGISTERED")}>
          <div className="mt-2 flex gap-4 text-sm">
            <Link href="/auth/login" className="font-semibold underline underline-offset-4">
              {t("auth.signIn")}
            </Link>
            <Link href="/auth/forgot" className="font-semibold underline underline-offset-4">
              {t("auth.forgotPassword")}
            </Link>
          </div>
        </Alert>
      ) : null}
      {otherError ? <Alert tone="error" className="mt-6" title={otherError} /> : null}

      <form
        className="mt-8 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label={t("auth.nameLabel")} error={fieldErrors.name}>
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("auth.namePlaceholder")}
              autoComplete="name"
              autoFocus
            />
          )}
        </Field>
        <Field label={t("auth.phoneLabel")} error={fieldErrors.phone}>
          {(p) => (
            <PhoneInput
              {...p}
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ""))}
              placeholder={t("auth.phonePlaceholder")}
            />
          )}
        </Field>
        <Field label={t("auth.emailLabel")} optional={t("auth.optional")} error={fieldErrors.email}>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("auth.emailPlaceholder")}
            />
          )}
        </Field>
        <Field label={t("auth.passwordLabel")} hint={t("auth.passwordHint")} error={fieldErrors.password}>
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
          disabled={name.trim().length < 2 || phone.replace(/\D/g, "").length < 9 || password.length < 8}
        >
          {t("auth.register")}
        </Button>
      </form>

      <p className="mt-6 text-center text-[15px] text-muted">
        {t("auth.haveAccount")}{" "}
        <Link href="/auth/login" className="font-semibold text-ink underline underline-offset-4">
          {t("auth.signIn")}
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

export default function RegisterPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Register />
    </Suspense>
  );
}

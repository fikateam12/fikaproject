"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { GoogleSignIn } from "@/components/auth/google-button";
import { Button } from "@/components/ui/button";
import { Alert, PageLoader } from "@/components/ui/feedback";
import { Field, Input, PasswordInput, PhoneInput } from "@/components/ui/form";
import { ApiError, apiFetch } from "@/lib/api";
import { saveCodeFlow } from "@/lib/code-flow";
import { errorMessage, fieldError } from "@/lib/errors";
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
  // What is missing or wrong, found before anything is sent: shown under each field.
  const [checked, setChecked] = useState<Partial<Record<"name" | "phone" | "email" | "password", string>>>(
    {},
  );

  const check = () => {
    const problems: typeof checked = {};
    if (!name.trim()) problems.name = t("formErrors.required");
    else if (name.trim().length < 2) problems.name = t("formErrors.tooShort", { min: 2 });
    if (!phone.trim()) problems.phone = t("formErrors.required");
    else if (!normalizeRwPhone(phone)) problems.phone = t("errors.PHONE_INVALID");
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      problems.email = t("errors.EMAIL_INVALID");
    if (!password) problems.password = t("formErrors.required");
    else if (password.length < 8) problems.password = t("formErrors.tooShort", { min: 8 });
    setChecked(problems);
    return Object.keys(problems).length === 0;
  };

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
  const emailTaken = err instanceof ApiError && err.code === "EMAIL_REGISTERED";
  const fieldErrors = {
    name: checked.name ?? fieldError(err, "name", t),
    phone: checked.phone ?? fieldError(err, "phone", t),
    email: checked.email ?? (emailTaken ? t("errors.EMAIL_REGISTERED") : fieldError(err, "email", t)),
    password: checked.password ?? fieldError(err, "password", t),
  };
  const otherError =
    err && !registered && !Object.values(fieldErrors).some(Boolean) ? errorMessage(err, t) : null;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.registerTitle")}</h1>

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

      <GoogleSignIn next={next} />
      <form
        className="mt-6 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (check()) submit.mutate();
        }}
      >
        <Field label={t("auth.nameLabel")} error={fieldErrors.name}>
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setChecked(({ name: _, ...rest }) => rest);
              }}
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
              onChange={(e) => {
                setPhone(e.target.value.replace(/[^\d\s]/g, ""));
                setChecked(({ phone: _, ...rest }) => rest);
              }}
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
              onChange={(e) => {
                setEmail(e.target.value);
                setChecked(({ email: _, ...rest }) => rest);
              }}
              placeholder={t("auth.emailPlaceholder")}
            />
          )}
        </Field>
        <Field label={t("auth.passwordLabel")} error={fieldErrors.password}>
          {(p) => (
            <PasswordInput
              placeholder={t("placeholders.newPassword")}
              {...p}
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setChecked(({ password: _, ...rest }) => rest);
              }}
            />
          )}
        </Field>
        <Button type="submit" size="xl" block loading={submit.isPending}>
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

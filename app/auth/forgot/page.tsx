"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, PhoneInput } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { saveCodeFlow } from "@/lib/code-flow";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { normalizeRwPhone } from "@/shared/money";
import type { CodeSentResponse } from "@/shared/types";

/** Texts a passenger a code to choose a new password. */
export default function ForgotPasswordPage() {
  const t = useT();
  const router = useRouter();
  const [phone, setPhone] = useState("");

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<CodeSentResponse>("/auth/password/forgot", { method: "POST", body: { phone } }),
    onSuccess: (res) => {
      saveCodeFlow({
        purpose: "reset",
        phone: normalizeRwPhone(phone) ?? phone,
        destination: res.destination,
        resendAt: Date.now() + res.resendIn * 1000,
      });
      router.push("/auth/reset");
    },
  });
  const error = submit.error
    ? hasFieldError(submit.error, "phone")
      ? t("errors.PHONE_INVALID")
      : errorMessage(submit.error, t)
    : undefined;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.forgotTitle")}</h1>
      <p className="mt-2 text-[15px] text-muted">{t("auth.forgotSubtitle")}</p>

      <form
        className="mt-8 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label={t("auth.phoneLabel")} error={error}>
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
          loading={submit.isPending}
          disabled={phone.replace(/\D/g, "").length < 9}
        >
          {t("auth.sendCode")}
        </Button>
      </form>

      <p className="mt-6 text-center text-[15px] text-muted">
        <Link href="/auth/login" className="font-semibold text-ink underline underline-offset-4">
          {t("auth.signIn")}
        </Link>
      </p>
    </div>
  );
}

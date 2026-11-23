"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field, Input, PhoneInput, Select } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { LOCALE_LABELS, LOCALES } from "@/shared/constants";
import type { AgentPassengerDTO } from "@/shared/types";

// Assisted onboarding (SRS 2.1): the agent opens a FIKA account for a walk-up passenger. The
// account carries the agent's code; the passenger gets an SMS saying how to book.

export default function AgentRegisterPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState("rw");
  const register = useMutation({
    mutationFn: () =>
      apiFetch<AgentPassengerDTO>("/agent/passengers", {
        method: "POST",
        body: { name: name.trim(), phone, language },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["agent"] }),
  });

  if (register.data) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <CheckCircle2 className="size-14 text-success-ink" aria-hidden />
        <p className="text-xl font-semibold">
          {t("agentPortal.register.done", { name: register.data.name ?? "", code: user?.agentCode ?? "" })}
        </p>
        <Button
          size="xl"
          block
          onClick={() => {
            setName("");
            setPhone("");
            register.reset();
          }}
        >
          {t("agentPortal.register.another")}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-5 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        register.mutate();
      }}
    >
      <div>
        <h1 className="text-xl font-bold">{t("agentPortal.register.title")}</h1>
        <p className="mt-1 text-muted">{t("agentPortal.register.subtitle")}</p>
      </div>
      <Field label={t("agentPortal.register.name")}>
        {(p) => (
          <Input
            placeholder={t("auth.namePlaceholder")}
            {...p}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            required
            minLength={2}
          />
        )}
      </Field>
      <Field label={t("agentPortal.register.phone")}>
        {(p) => (
          <PhoneInput
            {...p}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="788 123 456"
            required
          />
        )}
      </Field>
      <Field label={t("agentPortal.register.language")}>
        {(p) => (
          <Select {...p} value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_LABELS[l].native}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {register.error ? <Alert tone="error" title={errorMessage(register.error, t)} /> : null}
      <Button type="submit" size="xl" block loading={register.isPending}>
        {t("agentPortal.register.submit")}
      </Button>
    </form>
  );
}

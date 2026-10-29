"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole, safeNextPath } from "@/lib/utils";
import type { AuthResponse } from "@/shared/types";

const KINDS = ["staff", "agent", "admin"] as const;
type Kind = (typeof KINDS)[number];

/** Sign-in for bus company staff (operator admins, station desk agents), field agents and FIKA admins. */
function StaffLogin() {
  const t = useT();
  const router = useRouter();
  const { user, status, signIn } = useAuth();
  const next = safeNextPath(useSearchParams()?.get("next") ?? null);
  const [kind, setKind] = useState<Kind>("staff");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (status === "authenticated" && user) router.replace(next ?? homeForRole(user.role));
  }, [status, user, next, router]);

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<AuthResponse>("/auth/login", { method: "POST", body: { account: kind, login, password } }),
    onSuccess: (res) => {
      signIn(res);
      router.replace(next ?? homeForRole(res.account.role));
    },
  });

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">{t("auth.staffTitle")}</h1>
      <p className="mt-2 text-[15px] text-muted">{t("auth.staffSubtitle")}</p>

      <form
        className="mt-8 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label={t("auth.accountKind")}>
          {(p) => (
            <Select
              {...p}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind);
                submit.reset();
              }}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`auth.accountKinds.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t(`auth.staffLoginLabel.${kind}`)}>
          {(p) => (
            <Input
              {...p}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder={t(`auth.staffLoginPlaceholder.${kind}`)}
              autoComplete="username"
              autoFocus
            />
          )}
        </Field>
        <Field
          label={t("auth.passwordLabel")}
          error={submit.error ? errorMessage(submit.error, t) : undefined}
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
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
          disabled={login.trim().length < 3 || !password}
        >
          {t("auth.signIn")}
        </Button>
      </form>

      <p className="mt-6 text-sm text-muted">{t("auth.staffHint")}</p>
      <p className="mt-6 text-sm text-muted">
        <Link href="/auth/login" className="underline underline-offset-4">
          {t("auth.passengerLink")}
        </Link>
      </p>
    </div>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <StaffLogin />
    </Suspense>
  );
}

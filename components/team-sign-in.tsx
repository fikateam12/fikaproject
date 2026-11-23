"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { rememberSigninPath } from "@/lib/signin-path";
import { homeForRole, safeNextPath } from "@/lib/utils";
import type { AuthResponse } from "@/shared/types";

/**
 * Sign-in for the team, shown only at a secret address (proxy.ts): "team" is bus company staff and
 * field agents, who don't say which kind of account they have; "admin" is FIKA admins only.
 */
function TeamSignInForm({ account }: { account: "team" | "admin" }) {
  const t = useT();
  const router = useRouter();
  const { user, status, signIn } = useAuth();
  const next = safeNextPath(useSearchParams()?.get("next") ?? null);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const admin = account === "admin";

  useEffect(() => {
    if (status === "authenticated" && user) router.replace(next ?? homeForRole(user.role));
  }, [status, user, next, router]);

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<AuthResponse>("/auth/login", { method: "POST", body: { account, login, password } }),
    onSuccess: (res) => {
      rememberSigninPath();
      signIn(res);
      router.replace(next ?? homeForRole(res.account.role));
    },
  });

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">
        {t(admin ? "auth.adminTitle" : "auth.staffTitle")}
      </h1>
      <p className="mt-2 text-[15px] text-muted">{t(admin ? "auth.adminSubtitle" : "auth.staffSubtitle")}</p>

      <form
        className="mt-8 space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label={t(admin ? "auth.adminLoginLabel" : "auth.staffLoginLabel")}>
          {(p) => (
            <Input
              {...p}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder={admin ? t("auth.emailPlaceholder") : t("auth.staffLoginPlaceholder")}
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
              placeholder={t("placeholders.password")}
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

      <p className="mt-6 text-sm text-muted">{t(admin ? "auth.adminHint" : "auth.staffHint")}</p>
      {admin ? null : (
        <p className="mt-6 text-sm text-muted">
          <Link href="/auth/login" className="underline underline-offset-4">
            {t("auth.passengerLink")}
          </Link>
        </p>
      )}
    </div>
  );
}

export function TeamSignIn({ account }: { account: "team" | "admin" }) {
  return (
    <Suspense fallback={<PageLoader />}>
      <TeamSignInForm account={account} />
    </Suspense>
  );
}

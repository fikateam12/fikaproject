"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, hasFieldError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import type { AuthResponse } from "@/shared/types";

/** Any signed-in person changes their own password; their other sessions end. */
export function ChangePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const { signIn } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");

  const save = useMutation({
    mutationFn: () =>
      apiFetch<AuthResponse>("/auth/password/change", {
        method: "POST",
        body: { currentPassword: current, newPassword: next },
      }),
    onSuccess: (res) => {
      signIn(res);
      toast.success(t("portal.passwordChanged"));
      onOpenChange(false);
    },
  });

  useEffect(() => {
    if (!open) return;
    setCurrent("");
    setNext("");
    save.reset();
  }, [open, save.reset]);

  const newError = hasFieldError(save.error, "newPassword") ? t("auth.passwordHint") : undefined;
  const currentError = save.error && !newError ? errorMessage(save.error, t) : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("portal.changePassword")}
      size="sm"
      footer={
        <Button loading={save.isPending} disabled={!current || next.length < 8} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={t("portal.currentPassword")} error={currentError}>
          {(p) => (
            <Input
              placeholder={t("placeholders.currentPassword")}
              {...p}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        <Field label={t("portal.newPassword")} hint={t("auth.passwordHint")} error={newError}>
          {(p) => (
            <Input
              placeholder={t("placeholders.newPassword")}
              {...p}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

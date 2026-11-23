"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";

/** An admin sets a new password for someone's account (`path` is that account's password endpoint). */
export function SetPasswordDialog({
  path,
  name,
  open,
  onOpenChange,
}: {
  path: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [password, setPassword] = useState("");
  useEffect(() => {
    if (open) setPassword("");
  }, [open]);
  const save = useMutation({
    mutationFn: () => apiFetch(path, { method: "POST", body: { password } }),
    onSuccess: () => {
      toast.success(t("backoffice.company.passwordSet"));
      onOpenChange(false);
    },
    onError: (err) => toastError(err, t),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("backoffice.company.setPassword")}
      description={name}
      size="sm"
      footer={
        <Button loading={save.isPending} disabled={password.length < 8} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <Field label={t("portal.newPassword")} hint={t("backoffice.firstPasswordHint")}>
        {(p) => (
          <Input
            placeholder={t("placeholders.newPassword")}
            {...p}
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        )}
      </Field>
    </Dialog>
  );
}

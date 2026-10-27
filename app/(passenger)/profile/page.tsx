"use client";

import { useMutation } from "@tanstack/react-query";
import { Briefcase, ChevronRight, FileText, LogOut, Mail, Pencil, Phone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LanguageSwitcher } from "@/components/language-switcher";
import { GuestPrompt } from "@/components/passenger/guest";
import { PassengerShell, SectionLabel } from "@/components/passenger/shell";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PageLoader } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, hasFieldError, toastError } from "@/lib/errors";
import { useT } from "@/lib/i18n";
import { homeForRole } from "@/lib/utils";
import { formatPhone } from "@/shared/money";
import type { AccountDTO } from "@/shared/types";

function EmailDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const { user, setUser } = useAuth();
  const [value, setValue] = useState("");

  useEffect(() => {
    if (open) setValue(user?.email ?? "");
  }, [open, user]);

  const save = useMutation({
    mutationFn: () => apiFetch<AccountDTO>("/me", { method: "PATCH", body: { email: value.trim() || null } }),
    onSuccess: (account) => {
      setUser(account);
      toast.success(t("profile.updated"));
      onOpenChange(false);
    },
  });
  const error = save.error
    ? hasFieldError(save.error, "email")
      ? t("errors.EMAIL_INVALID")
      : errorMessage(save.error, t)
    : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("profile.email")}
      side="sheet"
      size="sm"
      footer={
        <Button block loading={save.isPending} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      }
    >
      <Field label={t("auth.emailLabel")} optional={t("auth.optional")} error={error}>
        {(p) => (
          <Input
            {...p}
            type="email"
            autoComplete="email"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("auth.emailPlaceholder")}
            autoFocus
          />
        )}
      </Field>
    </Dialog>
  );
}

export default function ProfilePage() {
  const t = useT();
  const router = useRouter();
  const { user, status, setUser, signOut } = useAuth();
  const [name, setName] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [editingEmail, setEditingEmail] = useState(false);

  useEffect(() => {
    if (user) setName(user.name ?? "");
  }, [user]);

  const update = useMutation({
    mutationFn: (body: { name: string }) => apiFetch<AccountDTO>("/me", { method: "PATCH", body }),
    onSuccess: (account) => {
      setUser(account);
      toast.success(t("profile.updated"));
      setEditingName(false);
    },
    onError: (err) => toastError(err, t),
  });

  if (status === "loading") {
    return (
      <PassengerShell>
        <PageLoader />
      </PassengerShell>
    );
  }
  if (!user) {
    return (
      <PassengerShell>
        <h1 className="mb-5 mt-4 text-3xl font-bold tracking-tight">{t("profile.title")}</h1>
        <GuestPrompt />
      </PassengerShell>
    );
  }

  // Passengers edit their own details; staff details are managed by their company or by FIKA.
  const isPassenger = user.type === "user";
  const staffPortal = isPassenger ? null : homeForRole(user.role);

  return (
    <PassengerShell>
      <h1 className="mb-6 mt-4 text-3xl font-bold tracking-tight">{t("profile.title")}</h1>

      <section className="flex items-center gap-4">
        <Avatar name={user.name} className="size-16 text-xl" />
        <div className="min-w-0 flex-1">
          {editingName ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim().length >= 2) update.mutate({ name: name.trim() });
              }}
            >
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label={t("profile.name")}
                autoFocus
              />
              <Button type="submit" loading={update.isPending}>
                {t("common.save")}
              </Button>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              <p className="truncate text-xl font-semibold">{user.name ?? "—"}</p>
              {isPassenger ? (
                <Button
                  variant="ghost"
                  size="iconSm"
                  aria-label={t("profile.editProfile")}
                  onClick={() => setEditingName(true)}
                >
                  <Pencil aria-hidden />
                </Button>
              ) : null}
            </div>
          )}
          <p className="text-sm text-muted">{t(`statuses.role.${user.role}`)}</p>
        </div>
      </section>

      <section className="mt-8">
        <SectionLabel>{t("profile.personal")}</SectionLabel>
        <div className="divide-y divide-line rounded-2xl bg-canvas">
          <div className="flex w-full items-center gap-4 px-5 py-4">
            <Phone className="size-5 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-faint">{t("profile.phone")}</span>
              <span className="block truncate text-[17px]">{formatPhone(user.phone) || "—"}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEditingEmail(true)}
            disabled={!isPassenger}
            className="flex w-full items-center gap-4 px-5 py-4 text-left"
          >
            <Mail className="size-5 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-faint">{t("profile.email")}</span>
              <span className="block truncate text-[17px]">{user.email ?? "—"}</span>
            </span>
            {isPassenger ? <ChevronRight className="size-5 text-faint" aria-hidden /> : null}
          </button>
          <div className="flex items-center justify-between gap-4 px-5 py-3">
            <span className="text-[17px]">{t("profile.language")}</span>
            <LanguageSwitcher />
          </div>
        </div>
      </section>

      <section className="mt-8 space-y-2">
        {staffPortal ? (
          <Link
            href={staffPortal}
            className="flex items-center gap-4 rounded-2xl bg-ink px-5 py-4 text-white"
          >
            <Briefcase className="size-5" aria-hidden />
            <span className="flex-1 font-semibold">
              {t("profile.openPortal", { portal: t(`profile.portals.${user.role}`) })}
            </span>
            <ChevronRight className="size-5" aria-hidden />
          </Link>
        ) : (
          <Link
            href="/partners/apply"
            className="flex items-center gap-4 rounded-2xl border border-line px-5 py-4"
          >
            <Briefcase className="size-5 text-muted" aria-hidden />
            <span className="flex-1">{t("profile.partner")}</span>
            <ChevronRight className="size-5 text-faint" aria-hidden />
          </Link>
        )}
        <Link href="/terms" className="flex items-center gap-4 rounded-2xl border border-line px-5 py-4">
          <FileText className="size-5 text-muted" aria-hidden />
          <span className="flex-1">{t("terms.title")}</span>
          <ChevronRight className="size-5 text-faint" aria-hidden />
        </Link>
        <Button
          variant="ghost"
          size="lg"
          block
          className="mt-2 text-error-ink"
          onClick={async () => {
            await signOut();
            router.push("/");
          }}
        >
          <LogOut aria-hidden />
          {t("profile.signOut")}
        </Button>
      </section>

      <EmailDialog open={editingEmail} onOpenChange={setEditingEmail} />
    </PassengerShell>
  );
}

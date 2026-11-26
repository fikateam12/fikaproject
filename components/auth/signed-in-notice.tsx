"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { homeForRole } from "@/lib/utils";

/**
 * On a sign-in page, says which account this device is already signed in to: continue with it, or
 * sign in with another one in the form below (which ends the first session).
 */
export function SignedInNotice({ next }: { next?: string | null }) {
  const t = useT();
  const router = useRouter();
  const { user, status, signOut } = useAuth();
  if (status !== "authenticated" || !user) return null;
  const name = user.name ?? user.email ?? user.phone ?? "";
  return (
    <div className="mt-6 rounded-card border border-line bg-canvas p-4">
      <p className="text-[15px]">
        {t("auth.signedInAs", { name })}{" "}
        <span className="text-muted">({t(`statuses.role.${user.role}`)})</span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => router.replace(next ?? homeForRole(user.role))}>
          {t("auth.continue")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void signOut()}>
          {t("common.signOut")}
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">{t("auth.orAnotherAccount")}</p>
    </div>
  );
}

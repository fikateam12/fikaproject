"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChangePasswordDialog } from "@/components/auth/change-password";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { PageLoader } from "@/components/ui/feedback";
import { apiFetch } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { formatPhone } from "@/shared/money";
import type { CompanyDTO } from "@/shared/types";

/** The company as FIKA registered it, and the operator admin's own password. */
export default function OperatorSettingsPage() {
  const t = useT();
  const [changingPassword, setChangingPassword] = useState(false);
  const { data: company } = useQuery({
    queryKey: ["ops", "company"],
    queryFn: () => apiFetch<CompanyDTO>("/operator/company"),
  });
  if (!company) return <PageLoader />;

  return (
    <div className="space-y-6">
      <PageHeader title={t("ops.settings.title")} />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={company.name} subtitle={t("ops.settings.managedByFika")} />
          <CardBody>
            <dl className="space-y-3 text-[15px]">
              <div>
                <dt className="text-sm text-muted">{t("ops.settings.registration")}</dt>
                <dd className="font-mono">{company.registrationNumber}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("ops.settings.contact")}</dt>
                <dd>
                  {[formatPhone(company.contactPhone), company.contactEmail].filter(Boolean).join(" · ")}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("ops.settings.headquarters")}</dt>
                <dd>{company.headquarters?.name ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t("ops.settings.status")}</dt>
                <dd>
                  <StatusBadge kind="company" status={company.status} />
                </dd>
              </div>
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t("portal.changePassword")} />
          <CardBody>
            <Button variant="outline" onClick={() => setChangingPassword(true)}>
              {t("portal.changePassword")}
            </Button>
          </CardBody>
        </Card>
      </div>
      <ChangePasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
    </div>
  );
}

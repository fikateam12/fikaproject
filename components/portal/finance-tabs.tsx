"use client";

import { Alert } from "@/components/ui/feedback";
import { usePublicConfig } from "@/lib/config";
import { useT } from "@/lib/i18n";
import { SubNav } from "./sub-nav";

/** The clearinghouse pages (SRS 2.1 "Financial Clearinghouse"), and a reminder while payments are simulated. */
export function FinanceTabs() {
  const t = useT();
  const config = usePublicConfig();
  const simulated =
    config.data && (config.data.payments.mtn === "mock" || config.data.payments.airtel === "mock");
  return (
    <div className="space-y-4">
      <SubNav
        label={t("backoffice.nav.finance")}
        items={[
          { href: "/admin/finance", label: t("backoffice.finance.tabs.overview") },
          { href: "/admin/finance/reconciliation", label: t("backoffice.finance.tabs.reconciliation") },
          { href: "/admin/finance/payouts", label: t("backoffice.finance.tabs.payouts") },
        ]}
      />
      {simulated ? <Alert tone="warning" title={t("backoffice.finance.simulated")} /> : null}
    </div>
  );
}

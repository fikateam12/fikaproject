"use client";

import { useT } from "@/lib/i18n";
import { SubNav } from "./sub-nav";

/** The master admin's field agent pages (SRS 2.1 "Field Agent Network Management"). */
export function AgentTabs() {
  const t = useT();
  return (
    <SubNav
      label={t("backoffice.nav.agents")}
      items={[
        { href: "/admin/agents", label: t("backoffice.agents.tabs.accounts") },
        { href: "/admin/agents/performance", label: t("backoffice.agents.tabs.performance") },
        { href: "/admin/agents/incentives", label: t("backoffice.agents.tabs.incentives") },
      ]}
    />
  );
}

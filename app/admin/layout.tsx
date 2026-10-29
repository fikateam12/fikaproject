"use client";

import {
  Activity,
  Banknote,
  Building2,
  Gauge,
  Landmark,
  LayoutGrid,
  Package,
  Settings,
  ShieldCheck,
  UserRoundCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal/shell";
import { RoleGate } from "@/components/role-gate";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

// Master System Admin dashboard (SRS 2.1).

function AdminFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const { user } = useAuth();
  const items = [
    { href: "/admin", label: t("backoffice.nav.overview"), icon: LayoutGrid },
    { href: "/admin/companies", label: t("backoffice.nav.companies"), icon: Building2 },
    { href: "/admin/agents", label: t("backoffice.nav.agents"), icon: UserRoundCheck },
    { href: "/admin/fare-caps", label: t("backoffice.nav.fareCaps"), icon: Gauge },
    { href: "/admin/cash", label: t("backoffice.nav.cash"), icon: Banknote },
    { href: "/admin/parcels", label: t("parcels.nav"), icon: Package },
    { href: "/admin/finance", label: t("backoffice.nav.finance"), icon: Landmark },
    { href: "/admin/telemetry", label: t("backoffice.nav.telemetry"), icon: Activity },
    { href: "/admin/audit", label: t("backoffice.nav.audit"), icon: ShieldCheck },
  ];
  return (
    <PortalShell
      brandLabel={t("portal.adminName")}
      root="/admin"
      items={items}
      settings={{ href: "/admin/settings", label: t("backoffice.nav.settings"), icon: Settings }}
      orgName="FIKA"
      orgSubtitle={user?.name ?? undefined}
    >
      {children}
    </PortalShell>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate roles={["master_admin"]}>
      <AdminFrame>{children}</AdminFrame>
    </RoleGate>
  );
}

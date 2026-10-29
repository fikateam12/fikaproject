"use client";

import {
  Banknote,
  BarChart3,
  Bus,
  CalendarClock,
  LayoutGrid,
  Package,
  Route,
  Settings,
  Ticket,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal/shell";
import { RoleGate } from "@/components/role-gate";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

// Transport Operator Admin portal (SRS 2.1).

function OperatorFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const { user } = useAuth();
  const company = user?.company;
  const items = [
    { href: "/operator", label: t("ops.nav.overview"), icon: LayoutGrid },
    { href: "/operator/trips", label: t("ops.nav.trips"), icon: Ticket },
    { href: "/operator/timetables", label: t("ops.nav.timetables"), icon: CalendarClock },
    { href: "/operator/routes", label: t("ops.nav.routes"), icon: Route },
    { href: "/operator/fleet", label: t("ops.nav.fleet"), icon: Bus },
    { href: "/operator/staff", label: t("ops.nav.staff"), icon: Users },
    { href: "/operator/cash", label: t("ops.nav.cash"), icon: Banknote },
    { href: "/operator/parcels", label: t("parcels.nav"), icon: Package },
    { href: "/operator/reports", label: t("ops.nav.reports"), icon: BarChart3 },
  ];
  // Staff of a suspended company can't sign in at all, so only approval is left to show.
  const banner =
    company && !company.approved ? (
      <div className="border-b border-amber-200 bg-warning-soft px-4 py-3 text-sm sm:px-6 lg:px-10">
        <strong className="font-semibold text-warning-ink">{t("portal.pendingApprovalTitle")}.</strong>{" "}
        <span className="text-muted">{t("portal.pendingApprovalBody")}</span>
      </div>
    ) : null;
  return (
    <PortalShell
      brandLabel={t("portal.operatorName")}
      root="/operator"
      items={items}
      settings={{ href: "/operator/settings", label: t("ops.nav.settings"), icon: Settings }}
      orgName={company?.name ?? "—"}
      orgSubtitle={user?.name ?? undefined}
      banner={banner}
    >
      {children}
    </PortalShell>
  );
}

export default function OperatorLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate roles={["operator_admin"]}>
      <OperatorFrame>{children}</OperatorFrame>
    </RoleGate>
  );
}

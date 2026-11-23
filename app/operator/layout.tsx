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
import type { Scope } from "@/shared/permissions";

// Transport Operator Admin portal (SRS 2.1), shared by Branch Managers, who see the pages of their
// rights only: their branch's trips, staff, cash, parcels and reports.

function OperatorFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const { user } = useAuth();
  const company = user?.company;
  const may = (scope: Scope | null) => !scope || !!user?.scopes.includes(scope);
  const items = (
    [
      { href: "/operator", label: t("ops.nav.overview"), icon: LayoutGrid, scope: null },
      { href: "/operator/trips", label: t("ops.nav.trips"), icon: Ticket, scope: "trips.manage" },
      {
        href: "/operator/timetables",
        label: t("ops.nav.timetables"),
        icon: CalendarClock,
        scope: "timetables.manage",
      },
      { href: "/operator/routes", label: t("ops.nav.routes"), icon: Route, scope: "timetables.manage" },
      { href: "/operator/fleet", label: t("ops.nav.fleet"), icon: Bus, scope: "fleet.manage" },
      { href: "/operator/staff", label: t("ops.nav.staff"), icon: Users, scope: "staff.manage" },
      { href: "/operator/cash", label: t("ops.nav.cash"), icon: Banknote, scope: "reconciliation.company" },
      { href: "/operator/parcels", label: t("parcels.nav"), icon: Package, scope: "parcels.register" },
      {
        href: "/operator/reports",
        label: t("ops.nav.reports"),
        icon: BarChart3,
        scope: "reconciliation.company",
      },
    ] as const
  )
    .filter((item) => may(item.scope))
    .map(({ scope: _, ...item }) => item);
  const branch = user?.role === "branch_manager";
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
      // Company settings are the agency owner's.
      settings={
        branch ? undefined : { href: "/operator/settings", label: t("ops.nav.settings"), icon: Settings }
      }
      orgName={
        branch && user?.station ? `${company?.name ?? "—"} · ${user.station.name}` : (company?.name ?? "—")
      }
      orgSubtitle={user?.name ?? undefined}
      banner={banner}
    >
      {children}
    </PortalShell>
  );
}

export default function OperatorLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate roles={["operator_admin", "branch_manager"]}>
      <OperatorFrame>{children}</OperatorFrame>
    </RoleGate>
  );
}

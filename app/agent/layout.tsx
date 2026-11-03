"use client";

import { Home, LogOut, Ticket, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { RoleGate } from "@/components/role-gate";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// FIKA Field Agent portal (SRS 2.1): built for a smartphone in a bus park. Agents register walk-up
// passengers, book for them, and follow their own results. They never check tickets.

const NAV = [
  { href: "/agent", key: "agentPortal.nav.home", icon: Home },
  { href: "/agent/book", key: "agentPortal.nav.book", icon: Ticket },
  { href: "/agent/register", key: "agentPortal.nav.register", icon: UserPlus },
  { href: "/agent/passengers", key: "agentPortal.nav.passengers", icon: Users },
] as const;

function AgentFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = usePathname() ?? "/";
  const { user, signOut } = useAuth();
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col">
      <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
        <Logo href="/agent" />
        <div className="flex items-center gap-2">
          <span className="rounded-tag bg-ink px-2 py-1 font-mono text-xs font-semibold text-white">
            {user?.agentCode}
          </span>
          <LanguageSwitcher compact />
          <button
            type="button"
            onClick={() => void signOut()}
            aria-label={t("common.signOut")}
            className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-subtle hover:text-ink"
          >
            <LogOut className="size-5" aria-hidden />
          </button>
        </div>
      </header>
      <main className="flex-1 px-5 pb-28">{children}</main>
      <nav
        aria-label={t("profile.portals.field_agent")}
        className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-xl border-t border-line bg-paper/95 backdrop-blur safe-bottom"
      >
        <ul className="grid grid-cols-4">
          {NAV.map(({ href, key, icon: Icon }) => {
            const active = href === "/agent" ? pathname === href : pathname.startsWith(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col items-center gap-1 py-3 text-xs font-medium transition-colors",
                    active ? "text-ink" : "text-faint hover:text-muted",
                  )}
                >
                  <Icon className="size-6" strokeWidth={active ? 2.2 : 1.8} aria-hidden />
                  {t(key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

export default function AgentLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate roles={["field_agent"]}>
      <AgentFrame>{children}</AgentFrame>
    </RoleGate>
  );
}

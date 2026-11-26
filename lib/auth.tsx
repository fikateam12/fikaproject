"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Role } from "@/shared/constants";
import type { AccountDTO, AuthResponse } from "@/shared/types";
import { apiFetch, refreshSession, setAccessToken } from "./api";
import { localeChosenOnDevice, useI18n } from "./i18n";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  /** The signed-in account: a passenger, bus company staff, a field agent or a FIKA admin. */
  user: AccountDTO | null;
  status: Status;
  signIn: (response: AuthResponse) => void;
  signOut: () => Promise<void>;
  setUser: (user: AccountDTO) => void;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const REFRESH_EVERY_MS = 12 * 60_000;
const SESSION_KEY = "fika_session_changed";

/** Tells the other open tabs of this browser that the account changed. */
function announceSessionChange(): void {
  try {
    localStorage.setItem(SESSION_KEY, String(Date.now()));
  } catch {
    // Storage blocked: other tabs catch up on their next refresh.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AccountDTO | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const { locale, setLocale } = useI18n();
  const queryClient = useQueryClient();

  const applyUser = useCallback(
    (next: AccountDTO | null) => {
      setUserState(next);
      setStatus(next ? "authenticated" : "anonymous");
      // Passengers keep their language on their account; staff use the one picked in the app. A
      // language picked on this device wins, so signing in never undoes a choice just made.
      if (next?.language && next.language !== locale) {
        if (localeChosenOnDevice()) {
          void apiFetch("/me", { method: "PATCH", body: { language: locale } }).catch(() => {});
        } else {
          void setLocale(next.language).catch(() => {});
        }
      }
    },
    [locale, setLocale],
  );

  const reload = useCallback(async () => {
    const session = await refreshSession();
    applyUser(session?.account ?? null);
  }, [applyUser]);

  // Restore the session from the refresh cookie on first load.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount
  useEffect(() => {
    void reload();
  }, []);

  // Keep the short-lived access token fresh while the app is open.
  useEffect(() => {
    if (status !== "authenticated") return;
    const timer = setInterval(() => void refreshSession(), REFRESH_EVERY_MS);
    return () => clearInterval(timer);
  }, [status]);

  // Another tab signed in or out: this one follows, so two accounts never show side by side.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_KEY) return;
      queryClient.clear();
      void reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [queryClient, reload]);

  const signIn = useCallback(
    (response: AuthResponse) => {
      setAccessToken(response.accessToken);
      // Nothing of the account signed in before stays on screen.
      queryClient.clear();
      applyUser(response.account);
      announceSessionChange();
    },
    [applyUser, queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST", retry: false });
    } finally {
      setAccessToken(null);
      queryClient.clear();
      applyUser(null);
      announceSessionChange();
    }
  }, [applyUser, queryClient]);

  const value = useMemo(
    () => ({ user, status, signIn, signOut, setUser: setUserState, reload }),
    [user, status, signIn, signOut, reload],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/**
 * Sends anonymous visitors to sign in (returning here afterwards). When `roles` is given, accounts
 * without one of them get `allowed: false` so the page can show a "no access" state. The API
 * enforces the same rules with the scopes in the access token; this only drives navigation.
 * Staff portals pass `signInPath` to send people to the staff sign-in page.
 */
export function useRequireAuth(
  roles?: Role[],
  signInPath: string | (() => string) = "/auth/login",
): { ready: boolean; allowed: boolean; user: AccountDTO | null } {
  const { user, status } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  useEffect(() => {
    if (status === "anonymous") {
      const target = typeof signInPath === "function" ? signInPath() : signInPath;
      if (target === "/") return router.replace("/");
      const next = typeof window !== "undefined" ? `${pathname}${window.location.search}` : pathname;
      router.replace(`${target}?next=${encodeURIComponent(next)}`);
    }
  }, [status, router, pathname, signInPath]);
  const allowed = !!user && (!roles || roles.includes(user.role));
  return { ready: status === "authenticated", allowed, user };
}

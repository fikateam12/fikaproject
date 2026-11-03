"use client";

import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { LOCALE_COOKIE, type Locale } from "@/shared/constants";
import { createTranslator, type Messages, type Translator } from "@/shared/i18n";
import { setApiLocale } from "./api";

// Client-side i18n. The root layout passes the messages for the visitor's language (the one chosen
// on this device, else Kinyarwanda); switching language loads the other catalog lazily, remembers the
// choice and re-renders the server components (the terms page, the page title).

const loaders: Record<Locale, () => Promise<Messages>> = {
  en: () => import("@/shared/i18n/messages/en").then((m) => m.en),
  fr: () => import("@/shared/i18n/messages/fr").then((m) => m.fr),
  rw: () => import("@/shared/i18n/messages/rw").then((m) => m.rw),
  sw: () => import("@/shared/i18n/messages/sw").then((m) => m.sw),
};

/** Whether someone chose a language on this device, rather than seeing the default. */
export function localeChosenOnDevice(): boolean {
  return document.cookie.split("; ").some((cookie) => cookie.startsWith(`${LOCALE_COOKIE}=`));
}

interface I18nContextValue {
  locale: Locale;
  t: Translator;
  setLocale: (locale: Locale) => Promise<void>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLocale,
  initialMessages,
  children,
}: {
  initialLocale: Locale;
  initialMessages: Messages;
  children: ReactNode;
}) {
  const router = useRouter();
  // Set while rendering: the children's first API calls leave before any effect of this provider.
  const [locale, setLocaleState] = useState<Locale>(() => {
    setApiLocale(initialLocale);
    return initialLocale;
  });
  const [messages, setMessages] = useState<Messages>(initialMessages);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback(
    async (next: Locale) => {
      const loaded = await loaders[next]();
      setMessages(loaded);
      setLocaleState(next);
      setApiLocale(next);
      // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in Firefox and older Safari
      document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
      router.refresh();
    },
    [router],
  );

  const t = useMemo(() => createTranslator(locale, messages), [locale, messages]);

  const value = useMemo(() => ({ locale, t, setLocale }), [locale, t, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}

export function useT(): Translator {
  return useI18n().t;
}

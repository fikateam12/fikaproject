"use client";

import { Check, Globe } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LOCALE_LABELS, LOCALES, type Locale } from "@/shared/constants";
import type { AccountDTO } from "@/shared/types";
import { Flag } from "./flag";
import { Menu, MenuItem, MenuLabel } from "./ui/menu";

// Language is the one thing that can't be asked in the visitor's language: they may not read the one
// on screen. So each language is named in itself with its flag, and this label is in all three.
const LANGUAGE_LABEL = "Ururimi · Language · Langue";

function useLanguageChoice() {
  const { locale, setLocale, t } = useI18n();
  const { user, setUser } = useAuth();

  const choose = async (next: Locale) => {
    if (next === locale) return;
    try {
      await setLocale(next);
    } catch {
      toast.error(t("common.offline"));
      return;
    }
    // Passengers keep the language on their account (SMS receipts use it); staff only on this device.
    if (user?.type === "user") {
      try {
        setUser(await apiFetch<AccountDTO>("/me", { method: "PATCH", body: { language: next } }));
      } catch {
        // The choice still applies on this device.
      }
    }
  };

  return { locale, choose };
}

/** All three languages in view at the top of the page, for passengers and anyone signing in. */
export function LanguageBar({ className }: { className?: string }) {
  const { locale, choose } = useLanguageChoice();
  return (
    <fieldset
      className={cn(
        "flex items-center justify-center gap-0.5 bg-subtle px-1 py-1.5 min-[360px]:gap-1 min-[360px]:px-2",
        className,
      )}
    >
      <legend className="sr-only">{LANGUAGE_LABEL}</legend>
      <Globe className="mr-0.5 hidden size-4 shrink-0 text-muted min-[360px]:block" aria-hidden />
      {LOCALES.map((l) => {
        const active = l === locale;
        return (
          <button
            key={l}
            type="button"
            lang={l}
            aria-pressed={active}
            onClick={() => void choose(l)}
            className={cn(
              "inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-xs font-semibold transition-colors min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-[13px] sm:px-3 sm:text-sm",
              active ? "bg-ink text-white" : "text-ink hover:bg-neutral-200",
            )}
          >
            <Flag locale={l} />
            {LOCALE_LABELS[l].native}
          </button>
        );
      })}
    </fieldset>
  );
}

/** The same choice in a menu, where a page header has no room for all three (staff portals, profile). */
export function LanguageSwitcher({ variant = "pill" }: { variant?: "pill" | "dark" }) {
  const { locale, choose } = useLanguageChoice();
  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label={LANGUAGE_LABEL}
          className={cn(
            "inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors",
            variant === "pill"
              ? "bg-subtle text-ink hover:bg-neutral-200"
              : "bg-white/10 text-white hover:bg-white/20",
          )}
        >
          <Globe className="size-4" aria-hidden />
          <Flag locale={locale} />
          {LOCALE_LABELS[locale].short}
        </button>
      }
    >
      <MenuLabel>{LANGUAGE_LABEL}</MenuLabel>
      {LOCALES.map((l) => (
        <MenuItem key={l} onSelect={() => void choose(l)} icon={<Flag locale={l} />}>
          <span lang={l} className="flex-1">
            {LOCALE_LABELS[l].native}
          </span>
          {l === locale ? <Check aria-hidden /> : null}
        </MenuItem>
      ))}
    </Menu>
  );
}

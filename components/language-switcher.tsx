"use client";

import { Check, ChevronDown } from "lucide-react";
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
// on screen. So each language shows its flag and is named in itself, and this label is in all four.
const LANGUAGE_LABEL = "Ururimi · Language · Langue · Lugha";

/**
 * The language menu of the navigation: the current language's flag and short name (KINY, EN…),
 * opening on all of them with their full names.
 * `compact` shows the flag only, for crowded headers.
 */
export function LanguageSwitcher({
  variant = "pill",
  compact = false,
}: {
  variant?: "pill" | "dark";
  compact?: boolean;
}) {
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

  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label={LANGUAGE_LABEL}
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border pl-1 text-xs font-semibold transition-colors",
            compact ? "pr-1.5" : "pr-2",
            variant === "pill"
              ? "border-line bg-paper text-ink hover:bg-subtle"
              : "border-white/15 bg-white/10 text-white hover:bg-white/20",
          )}
        >
          <Flag locale={locale} size={20} />
          {compact ? null : <span className="tracking-wide">{LOCALE_LABELS[locale].short}</span>}
          <ChevronDown className="size-3.5 opacity-50" aria-hidden />
        </button>
      }
    >
      <MenuLabel>{LANGUAGE_LABEL}</MenuLabel>
      {LOCALES.map((l) => (
        <MenuItem key={l} onSelect={() => void choose(l)} icon={<Flag locale={l} size={22} />}>
          <span lang={l} className={cn("flex-1 pr-4", l === locale && "font-semibold")}>
            {LOCALE_LABELS[l].native}
          </span>
          {l === locale ? <Check className="text-ink" aria-hidden /> : null}
        </MenuItem>
      ))}
    </Menu>
  );
}

import { type Locale, TIME_ZONE } from "@/shared/constants";
import type { Translator } from "@/shared/i18n";

// Locale-aware display helpers. Everything is shown in Rwanda time regardless of device settings.

// Browsers don't all carry Kinyarwanda and Swahili dates, so those take the en-GB layout with
// these names: short and long, by the first three letters of the English name.
const INTL_LOCALE: Record<Locale, string> = { en: "en-GB", fr: "fr-FR", rw: "en-GB", sw: "en-GB" };
type DateNames = Record<"month" | "weekday", Record<string, [string, string]>>;
const RW_NAMES: DateNames = {
  month: {
    Jan: ["Mut", "Mutarama"],
    Feb: ["Gas", "Gashyantare"],
    Mar: ["Wer", "Werurwe"],
    Apr: ["Mat", "Mata"],
    May: ["Gic", "Gicurasi"],
    Jun: ["Kam", "Kamena"],
    Jul: ["Nya", "Nyakanga"],
    Aug: ["Kan", "Kanama"],
    Sep: ["Nze", "Nzeri"],
    Oct: ["Ukw", "Ukwakira"],
    Nov: ["Ugu", "Ugushyingo"],
    Dec: ["Uku", "Ukuboza"],
  },
  weekday: {
    Sun: ["Cyu", "Ku cyumweru"],
    Mon: ["Mbe", "Kuwa mbere"],
    Tue: ["Kab", "Kuwa kabiri"],
    Wed: ["Gtu", "Kuwa gatatu"],
    Thu: ["Kan", "Kuwa kane"],
    Fri: ["Gnu", "Kuwa gatanu"],
    Sat: ["Gnd", "Kuwa gatandatu"],
  },
};

const SW_NAMES: DateNames = {
  month: {
    Jan: ["Jan", "Januari"],
    Feb: ["Feb", "Februari"],
    Mar: ["Mac", "Machi"],
    Apr: ["Apr", "Aprili"],
    May: ["Mei", "Mei"],
    Jun: ["Jun", "Juni"],
    Jul: ["Jul", "Julai"],
    Aug: ["Ago", "Agosti"],
    Sep: ["Sep", "Septemba"],
    Oct: ["Okt", "Oktoba"],
    Nov: ["Nov", "Novemba"],
    Dec: ["Des", "Desemba"],
  },
  weekday: {
    Sun: ["Jpi", "Jumapili"],
    Mon: ["Jtt", "Jumatatu"],
    Tue: ["Jnn", "Jumanne"],
    Wed: ["Jtn", "Jumatano"],
    Thu: ["Alh", "Alhamisi"],
    Fri: ["Iju", "Ijumaa"],
    Sat: ["Jmo", "Jumamosi"],
  },
};
const NAMES: Partial<Record<Locale, DateNames>> = { rw: RW_NAMES, sw: SW_NAMES };

function dateText(value: Date, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  const format = new Intl.DateTimeFormat(INTL_LOCALE[locale], options);
  const own = NAMES[locale];
  if (!own) return format.format(value);
  return format
    .formatToParts(value)
    .map((part) => {
      if (part.type !== "month" && part.type !== "weekday") return part.value;
      const names = own[part.type][part.value.slice(0, 3)];
      return names ? names[options[part.type] === "long" ? 1 : 0] : part.value;
    })
    .join("");
}

export function formatDate(
  value: string | Date,
  locale: Locale,
  opts: Intl.DateTimeFormatOptions = {},
): string {
  return dateText(new Date(value), locale, {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    ...opts,
  });
}

export function formatDayLabel(dateStr: string, locale: Locale, t: Translator, today: string): string {
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (dateStr === today) return t("common.today");
  if (dateStr === tomorrow.toISOString().slice(0, 10)) return t("common.tomorrow");
  return dateText(new Date(`${dateStr}T12:00:00Z`), locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function formatDateTime(value: string | Date, locale: Locale): string {
  return dateText(new Date(value), locale, {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function weekdayShort(day: number, locale: Locale): string {
  // 2023-01-01 was a Sunday.
  return dateText(new Date(Date.UTC(2023, 0, 1 + day, 12)), locale, { weekday: "short", timeZone: "UTC" });
}

export function relativeTime(value: string | Date, t: Translator): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return t("common.justNow");
  if (minutes < 60) return t("common.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("common.hoursAgo", { count: hours });
  return t("common.daysAgo", { count: Math.round(hours / 24) });
}

export function chartLabel(label: string, locale: Locale): string {
  if (/^\d{4}-\d{2}$/.test(label)) {
    return dateText(new Date(`${label}-15T12:00:00Z`), locale, { month: "short", timeZone: "UTC" });
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    return dateText(new Date(`${label}T12:00:00Z`), locale, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  }
  return label;
}

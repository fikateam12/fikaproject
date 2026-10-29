import { cookies, headers } from "next/headers";
import { DEFAULT_SETTINGS, LOCALE_COOKIE, type Locale } from "@/shared/constants";
import { isLocale, resolveLocale } from "@/shared/i18n";
import type { PublicConfigDTO } from "@/shared/types";

// Helpers for server components only (they read request cookies/headers).

/** The visitor's language: saved choice first, then the browser's Accept-Language. */
export async function requestLocale(): Promise<Locale> {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(stored)) return stored;
  return resolveLocale((await headers()).get("accept-language"));
}

/**
 * Support contacts set by the master admin, falling back to the defaults when the database can't be
 * reached. The API runs in this same app, so its settings are read directly; with a separately
 * hosted API (EXTERNAL_API_URL) they're asked of it.
 */
export async function supportContacts(): Promise<{ phone: string; email: string }> {
  try {
    const external = process.env.EXTERNAL_API_URL?.replace(/\/$/, "");
    if (external) {
      const res = await fetch(`${external}/api/v1/config`, { next: { revalidate: 300 } });
      if (res.ok) {
        const config = (await res.json()) as PublicConfigDTO;
        return { phone: config.supportPhone, email: config.supportEmail };
      }
    } else {
      const { ensureDatabase } = await import("@/server/db");
      const { getSettings } = await import("@/server/services/settings");
      if (await ensureDatabase()) {
        const settings = await getSettings();
        return { phone: settings.supportPhone, email: settings.supportEmail };
      }
    }
  } catch {
    // Fall through to defaults.
  }
  return { phone: DEFAULT_SETTINGS.supportPhone, email: DEFAULT_SETTINGS.supportEmail };
}

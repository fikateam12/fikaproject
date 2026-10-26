import { DEFAULT_SETTINGS, MAX_PLACES_PER_BOOKING } from "../../shared/constants";
import { db } from "../db";

// Runtime settings live in app_settings as key/value text rows that admins can change without a
// redeploy. Keys that are not stored fall back to the defaults below. Cached briefly.

export interface RuntimeSettings {
  supportPhone: string;
  supportEmail: string;
  maxBookingSeats: number;
  platformFeePercent: number;
}

const TTL_MS = 15_000;
let cache: { at: number; value: RuntimeSettings } | null = null;

export async function getSettings(): Promise<RuntimeSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const { rows } = await db().query<{ key: string; value: string }>("select key, value from app_settings");
  const stored = new Map(rows.map((r) => [r.key, r.value.trim()]));
  const num = (key: string, fallback: number) => {
    const n = Number(stored.get(key));
    return stored.has(key) && Number.isFinite(n) ? n : fallback;
  };
  const value = {
    supportPhone: stored.get("support_phone") || DEFAULT_SETTINGS.supportPhone,
    supportEmail: stored.get("support_email") || DEFAULT_SETTINGS.supportEmail,
    maxBookingSeats: num("max_booking_seats", MAX_PLACES_PER_BOOKING),
    platformFeePercent: num("platform_fee_percent", DEFAULT_SETTINGS.commissionRate * 100),
  };
  cache = { at: Date.now(), value };
  return value;
}

export function clearSettingsCache(): void {
  cache = null;
}

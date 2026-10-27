import { DEFAULT_SETTINGS, MAX_PLACES_PER_BOOKING } from "../../shared/constants";
import type { CommissionDTO } from "../../shared/types";
import { transaction } from "../db";
import { insertAuditLog } from "../models/audit";
import { findAllSettings, upsertSetting } from "../models/settings";
import type { AccessClaims } from "./tokens";

// Runtime settings live in app_settings as key/value text rows that admins can change without a
// redeploy. Keys that are not stored fall back to the defaults below. Cached briefly.

export interface RuntimeSettings {
  supportPhone: string;
  supportEmail: string;
  maxBookingSeats: number;
  /** Platform commission on each ticket (SRS 2.1). */
  commission: CommissionDTO;
}

const TTL_MS = 15_000;
let cache: { at: number; value: RuntimeSettings } | null = null;

export async function getSettings(): Promise<RuntimeSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const stored = new Map((await findAllSettings()).map((r) => [r.key, r.value.trim()]));
  const num = (key: string, fallback: number) => {
    const n = Number(stored.get(key));
    return stored.has(key) && Number.isFinite(n) ? n : fallback;
  };
  const flat = stored.get("commission_model") === "flat";
  const value = {
    supportPhone: stored.get("support_phone") || DEFAULT_SETTINGS.supportPhone,
    supportEmail: stored.get("support_email") || DEFAULT_SETTINGS.supportEmail,
    maxBookingSeats: num("max_booking_seats", MAX_PLACES_PER_BOOKING),
    commission: flat
      ? { model: "flat" as const, value: num("commission_flat_rwf", 0) }
      : {
          model: "percent" as const,
          value: num("platform_fee_percent", DEFAULT_SETTINGS.commissionRate * 100),
        },
  };
  cache = { at: Date.now(), value };
  return value;
}

export function clearSettingsCache(): void {
  cache = null;
}

/** Master System Admin: percentage of the fare or flat fee per ticket (SRS 2.1). */
export async function setCommission(
  actor: AccessClaims,
  input: CommissionDTO,
  ip: string | null,
): Promise<CommissionDTO> {
  const before = (await getSettings()).commission;
  await transaction(async (client) => {
    await upsertSetting("commission_model", input.model, actor.sub, client);
    const key = input.model === "flat" ? "commission_flat_rwf" : "platform_fee_percent";
    await upsertSetting(key, String(input.value), actor.sub, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "settings.commission",
        entityType: "settings",
        entityId: null,
        oldData: before,
        newData: input,
        ip,
      },
      client,
    );
  });
  clearSettingsCache();
  return (await getSettings()).commission;
}

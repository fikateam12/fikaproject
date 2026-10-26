import { Router } from "express";
import { BRAND_NAME, DEFAULT_SETTINGS, LOCALES } from "../../shared/constants";
import type { PublicConfigDTO } from "../../shared/types";
import { config } from "../config";
import { databaseStatus } from "../db";
import { listLocations } from "../services/locations";
import { getSettings } from "../services/settings";

export const publicRouter = Router();

// 503 only when a configured database does not answer; without DATABASE_URL the API itself is fine.
publicRouter.get("/health", async (_req, res) => {
  const db = await databaseStatus();
  res.status(db === "down" ? 503 : 200).json({ ok: db !== "down", db, time: new Date().toISOString() });
});

publicRouter.get("/config", async (_req, res) => {
  const settings = await getSettings();
  const dto: PublicConfigDTO = {
    brand: BRAND_NAME,
    // Accounts sign in with a password (users table): there is no Google or email-code sign-in.
    googleEnabled: false,
    emailOtpEnabled: false,
    // Payments are MTN or Airtel mobile money only (payments.provider).
    payments: { mtn: config.payments.mtn.mode, airtel: config.payments.airtel.mode, cash: false },
    locales: [...LOCALES],
    supportPhone: settings.supportPhone,
    supportEmail: settings.supportEmail,
    maxPlacesPerBooking: settings.maxBookingSeats,
    fareCapEnforcement: DEFAULT_SETTINGS.fareCapEnforcement,
  };
  res.json(dto);
});

publicRouter.get("/locations", async (_req, res) => {
  res.json(await listLocations());
});

// Bus parks, for the departure-board picker.
publicRouter.get("/stations", async (_req, res) => {
  res.json((await listLocations()).filter((l) => l.isStation && l.active));
});

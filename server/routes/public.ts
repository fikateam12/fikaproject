import { Router } from "express";
import { z } from "zod";
import { BRAND_NAME, DEFAULT_SETTINGS, LOCALES } from "../../shared/constants";
import type { PublicConfigDTO } from "../../shared/types";
import { config } from "../config";
import { databaseStatus } from "../db";
import { readStoredObject, signedObjectUrl } from "../integrations/storage";
import { notFound } from "../lib/errors";
import { validate } from "../middleware";
import { logoKey } from "../services/companies";
import { listConnections, listLocations } from "../services/locations";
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
    // Payments are MTN or Airtel mobile money only (payments.provider).
    payments: { mtn: config.payments.mtn.mode, airtel: config.payments.airtel.mode, cash: false },
    locales: [...LOCALES],
    supportPhone: settings.supportPhone,
    supportEmail: settings.supportEmail,
    maxPlacesPerBooking: settings.maxBookingSeats,
    fareCapEnforcement: DEFAULT_SETTINGS.fareCapEnforcement,
    googleSignIn: config.google.enabled,
  };
  res.json(dto);
});

publicRouter.get("/locations", async (_req, res) => {
  res.json(await listLocations());
});

// The journeys that exist (stops with a RURA fare between them), for the From and To pickers.
publicRouter.get("/locations/connections", async (_req, res) => {
  res.json(await listConnections());
});

// Bus parks, for the departure-board picker.
publicRouter.get("/stations", async (_req, res) => {
  res.json((await listLocations()).filter((l) => l.isStation && l.active));
});

const LOGO_TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

// A bus company's logo, for search results and tickets (SRS 4.1, 4.4). Its URL changes with the
// logo (?v=), so it can be cached for a year.
publicRouter.get(
  "/companies/:id/logo",
  validate({ params: z.object({ id: z.uuid() }) }),
  async (req, res) => {
    const key = await logoKey((req.valid.params as { id: string }).id);
    if (config.storage.driver === "s3") {
      res.setHeader("Cache-Control", "public, max-age=240");
      res.redirect(302, signedObjectUrl(key, 300));
      return;
    }
    const file = await readStoredObject(key);
    if (!file) throw notFound();
    res.setHeader(
      "Content-Type",
      file.contentType ?? LOGO_TYPES[key.split(".").pop() ?? ""] ?? "application/octet-stream",
    );
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(file.data);
  },
);

import { type RequestHandler, type Response, Router } from "express";
import { z } from "zod";
import type { ApiKeyScope } from "../../shared/permissions";
import { isValidDateString } from "../../shared/time";
import { ApiError } from "../lib/errors";
import { query, rateLimit, validate } from "../middleware";
import { claimsForApiKey } from "../services/api-keys";
import { listBuses, listDrivers } from "../services/fleet";
import { revenueReport } from "../services/reports";
import { listRoutes } from "../services/routes";
import { listTimetables, listTrips } from "../services/timetables";
import type { AccessClaims } from "../services/tokens";

// Company API keys (SRS 2.1 "issue company API keys"): a bus company's own systems read its data
// here, with the key FIKA issued in the X-Api-Key header. Every route only reads, and each needs
// the scope it reads (fleet, trips or reports); the answers are those of the operator portal.

export const partnerRouter = Router();

/** Checks the X-Api-Key header and that the key may read this; the key's claims go in res.locals. */
function requireApiKey(scope: ApiKeyScope): RequestHandler {
  return async (req, res, next) => {
    try {
      const found = await claimsForApiKey(req.header("x-api-key")?.trim() ?? "");
      if (!found) throw new ApiError(401, "API_KEY_INVALID");
      if (!found.scopes.includes(scope)) throw new ApiError(403, "API_KEY_SCOPE", { needed: scope });
      res.locals.partner = found.claims;
      next();
    } catch (err) {
      next(err);
    }
  };
}

const partnerOf = (res: Response): AccessClaims => res.locals.partner as AccessClaims;

// A company's systems may poll: 120 requests a minute per key, counted before the key is looked up.
const keyLimit = rateLimit({
  name: "partner",
  key: (req) => req.header("x-api-key")?.trim().slice(0, 100) || null,
  max: 120,
  windowMs: 60_000,
});

const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");

partnerRouter.get("/partner/buses", keyLimit, requireApiKey("fleet"), async (_req, res) => {
  res.json(await listBuses(partnerOf(res)));
});

partnerRouter.get("/partner/drivers", keyLimit, requireApiKey("fleet"), async (_req, res) => {
  res.json(await listDrivers(partnerOf(res)));
});

partnerRouter.get("/partner/routes", keyLimit, requireApiKey("trips"), async (_req, res) => {
  res.json(await listRoutes(partnerOf(res)));
});

partnerRouter.get("/partner/timetables", keyLimit, requireApiKey("trips"), async (_req, res) => {
  res.json(await listTimetables(partnerOf(res)));
});

const tripList = z.object({
  date: day.optional(),
  days: z.coerce.number().int().min(1).max(31).default(7),
  routeId: z.uuid().optional(),
});

partnerRouter.get(
  "/partner/trips",
  keyLimit,
  requireApiKey("trips"),
  validate({ query: tripList }),
  async (req, res) => {
    res.json(await listTrips(partnerOf(res), query<z.infer<typeof tripList>>(req)));
  },
);

const range = z.object({ from: day, to: day });

partnerRouter.get(
  "/partner/reports/revenue",
  keyLimit,
  requireApiKey("reports"),
  validate({ query: range }),
  async (req, res) => {
    const q = query<z.infer<typeof range>>(req);
    res.json(await revenueReport(partnerOf(res), q.from, q.to));
  },
);

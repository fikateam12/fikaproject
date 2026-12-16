import { type Request, Router } from "express";
import { z } from "zod";
import { normalizeRwPhone } from "../../shared/money";
import { normalizeParcelCode, PARCEL_CODE_PATTERN, PICKUP_CODE_PATTERN } from "../../shared/parcels";
import { isValidDateString, kigaliDate } from "../../shared/time";
import { body, claimsOf, query, requireScope, validate } from "../middleware";
import {
  companyReport,
  deskSummary,
  dispatchParcel,
  findParcels,
  flagDispute,
  handOverParcel,
  listRates,
  logParcel,
  parcelDetail,
  parcelManifest,
  parcelsCsv,
  platformOverview,
  publicReceipt,
  receiveParcel,
  reissueReceipt,
  saveRates,
  syncOffline,
  trackParcel,
} from "../services/parcels";
import { idempotencyKey, phoneSchema } from "./schemas";

// Parcel logistics (SRS section 6), with the rights of the 6.3.2 matrix: station agents and agency
// owners take in, move, hand over and reissue parcels (parcels.register, parcels.custody); FIKA
// reads everything and resends digital receipts (parcels.track); anyone can track a parcel by its
// ID or open the receipt link they were given.

export const parcelRouter = Router();

const id = z.object({ id: z.uuid() });
const params = (req: Request) => req.valid.params as { id: string };
const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");
const meta = (req: Request) => ({ ip: req.ip ?? null, locale: req.locale });

const parcelFields = {
  destinationStationId: z.uuid(),
  senderName: z.string().trim().min(2).max(120),
  senderPhone: phoneSchema,
  receiverName: z.string().trim().min(2).max(120),
  receiverPhone: phoneSchema,
  description: z.string().trim().min(2).max(300),
  // Agreed at the desk; FIKA computes no price (6.2.1 stage 1).
  feeRwf: z.number().int().min(0).max(10_000_000),
  paymentMethod: z.enum(["cash", "momo"]),
};

// ── At the desk ──────────────────────────────────────────────────────────────

// 6.2.1 stages 2–4: log the parcel, get the receipt with the pickup code. X-Idempotency-Key makes a
// retried request return the same parcel.
parcelRouter.post(
  "/desk/parcels",
  requireScope("parcels.register"),
  validate({ body: z.object({ ...parcelFields, originStationId: z.uuid().nullable().default(null) }) }),
  async (req, res) => {
    res
      .status(201)
      .json(await logParcel(claimsOf(req), body(req), { ...meta(req), idempotencyKey: idempotencyKey(req) }));
  },
);

// 6.3.3 A: the station agent's dashboard.
parcelRouter.get("/desk/parcels/summary", requireScope("parcels.register"), async (req, res) => {
  res.json(await deskSummary(claimsOf(req)));
});

// 6.2.3 B: the branch manifest for offline handovers, and parcel IDs for offline intake.
parcelRouter.get("/desk/parcels/manifest", requireScope("parcels.custody"), async (req, res) => {
  res.json(await parcelManifest(claimsOf(req)));
});

const pickupCode = z.string().trim().regex(PICKUP_CODE_PATTERN);
const clientId = z.string().regex(/^[\w.:-]{8,100}$/);

// 6.2.3 B: what the desk did offline, in one batch.
parcelRouter.post(
  "/desk/parcels/sync",
  requireScope("parcels.custody"),
  validate({
    body: z.object({
      parcels: z
        .array(
          z.object({
            ...parcelFields,
            clientId,
            code: z.string().regex(PARCEL_CODE_PATTERN),
            pickupCode,
            recordedAt: z.coerce.date(),
          }),
        )
        .max(200)
        .default([]),
      handovers: z
        .array(
          z.object({
            clientId,
            parcelId: z.uuid(),
            receiverPhone: phoneSchema,
            pickupCode,
            verifiedAt: z.coerce.date(),
          }),
        )
        .max(200)
        .default([]),
    }),
  }),
  async (req, res) => {
    res.json(await syncOffline(claimsOf(req), body(req), req.ip ?? null));
  },
);

// 6.2.1 stage 5: the receiver's phone number and pickup code release the parcel.
parcelRouter.post(
  "/desk/parcels/handover",
  requireScope("parcels.custody"),
  validate({ body: z.object({ receiverPhone: phoneSchema, pickupCode }) }),
  async (req, res) => {
    res.json(await handOverParcel(claimsOf(req), body(req), req.ip ?? null));
  },
);

// ── Custody, lookup and receipts ─────────────────────────────────────────────

// 6.2.2 A: search by sender phone, receiver phone or parcel ID.
parcelRouter.get(
  "/parcels/search",
  requireScope("parcels.track"),
  validate({ query: z.object({ q: z.string().trim().min(3).max(40) }) }),
  async (req, res) => {
    const q = query<{ q: string }>(req).q;
    const code = normalizeParcelCode(q);
    res.json(await findParcels(claimsOf(req), { phone: code ? null : normalizeRwPhone(q), code }));
  },
);

parcelRouter.get(
  "/parcels/:id",
  requireScope("parcels.track"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await parcelDetail(claimsOf(req), params(req).id));
  },
);

parcelRouter.post(
  "/parcels/:id/dispatch",
  requireScope("parcels.custody"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await dispatchParcel(claimsOf(req), params(req).id, req.ip ?? null));
  },
);

parcelRouter.post(
  "/parcels/:id/arrive",
  requireScope("parcels.custody"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await receiveParcel(claimsOf(req), params(req).id, req.ip ?? null));
  },
);

// A [DUPLICATE REPRINT] for the desk printer (staff only: FIKA prints nothing at a desk).
parcelRouter.post(
  "/parcels/:id/reprint",
  requireScope("parcels.register"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await reissueReceipt(claimsOf(req), params(req).id, "reprint", meta(req)));
  },
);

// The digital receipt again, to share by WhatsApp (staff and FIKA).
parcelRouter.post(
  "/parcels/:id/resend",
  requireScope("parcels.track"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await reissueReceipt(claimsOf(req), params(req).id, "resend", meta(req)));
  },
);

parcelRouter.post(
  "/parcels/:id/dispute",
  requireScope("parcels.custody"),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3).max(500) }) }),
  async (req, res) => {
    res.json(await flagDispute(claimsOf(req), params(req).id, body(req), req.ip ?? null));
  },
);

parcelRouter.post(
  "/parcels/:id/resolve",
  requireScope("parcels.custody"),
  validate({ params: id, body: z.object({ resolution: z.string().trim().min(3).max(500) }) }),
  async (req, res) => {
    res.json(await flagDispute(claimsOf(req), params(req).id, body(req), req.ip ?? null));
  },
);

// ── Agency owner (6.3.3 B) ───────────────────────────────────────────────────

const reportQuery = z.object({
  from: day.default(() => kigaliDate()),
  to: day.default(() => kigaliDate()),
  period: z.enum(["day", "week", "month"]).default("day"),
});
const range = z.object({ from: day, to: day });

parcelRouter.get(
  "/operator/parcels/report",
  requireScope("reconciliation.company"),
  validate({ query: reportQuery }),
  async (req, res) => {
    res.json(await companyReport(claimsOf(req), query<z.infer<typeof reportQuery>>(req)));
  },
);

parcelRouter.get(
  "/operator/parcels/export",
  requireScope("reconciliation.company"),
  validate({ query: range }),
  async (req, res) => {
    const { from, to } = query<z.infer<typeof range>>(req);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="fika-parcels-${from}-to-${to}.csv"`);
    res.send(await parcelsCsv(claimsOf(req), from, to));
  },
);

const ratesBody = z.object({
  rates: z
    .array(
      z.object({ label: z.string().trim().min(1).max(60), feeRwf: z.number().int().min(0).max(10_000_000) }),
    )
    .max(30),
});

// Guide prices: read by every desk of the company, set by the agency owner (6.3.2).
parcelRouter.get("/operator/parcels/rates", requireScope("parcels.register"), async (req, res) => {
  res.json(await listRates(claimsOf(req)));
});

parcelRouter.put(
  "/operator/parcels/rates",
  requireScope("timetables.manage"),
  validate({ body: ratesBody }),
  async (req, res) => {
    res.json(await saveRates(claimsOf(req), body<z.infer<typeof ratesBody>>(req).rates, req.ip ?? null));
  },
);

// ── FIKA (6.3.3 C) ───────────────────────────────────────────────────────────

parcelRouter.get(
  "/admin/parcels/overview",
  requireScope("reconciliation.global"),
  validate({ query: reportQuery }),
  async (req, res) => {
    res.json(await platformOverview(query<z.infer<typeof reportQuery>>(req)));
  },
);

parcelRouter.get(
  "/admin/parcels/export",
  requireScope("reconciliation.global"),
  validate({ query: range }),
  async (req, res) => {
    const { from, to } = query<z.infer<typeof range>>(req);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="fika-parcels-all-${from}-to-${to}.csv"`);
    res.send(await parcelsCsv(claimsOf(req), from, to));
  },
);

// Platform overrides of a company's guide prices.
parcelRouter.get(
  "/admin/companies/:id/parcel-rates",
  requireScope("companies.onboard"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await listRates(claimsOf(req), params(req).id));
  },
);

parcelRouter.put(
  "/admin/companies/:id/parcel-rates",
  requireScope("companies.onboard"),
  validate({ params: id, body: ratesBody }),
  async (req, res) => {
    res.json(
      await saveRates(
        claimsOf(req),
        body<z.infer<typeof ratesBody>>(req).rates,
        req.ip ?? null,
        params(req).id,
      ),
    );
  },
);

// ── Public ───────────────────────────────────────────────────────────────────

parcelRouter.get(
  "/parcels/track/:code",
  validate({
    params: z.object({
      code: z
        .string()
        .trim()
        .max(20)
        .refine((v) => normalizeParcelCode(v) !== null, "Invalid parcel ID")
        .transform((v) => normalizeParcelCode(v) as string),
    }),
  }),
  async (req, res) => {
    res.json(await trackParcel((req.valid.params as { code: string }).code));
  },
);

parcelRouter.get(
  "/parcels/receipt/:token",
  validate({ params: z.object({ token: z.string().max(200) }) }),
  async (req, res) => {
    res.json(await publicReceipt((req.valid.params as { token: string }).token));
  },
);

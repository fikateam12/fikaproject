import { type Request, Router } from "express";
import { z } from "zod";
import { isValidDateString } from "../../shared/time";
import { config } from "../config";
import { safeEqual } from "../lib/crypto";
import { badRequest, forbidden } from "../lib/errors";
import {
  body,
  byBodyField,
  claimsOf,
  query,
  rateLimit,
  requireAuth,
  requireScope,
  validate,
} from "../middleware";
import { checkout, getBooking, listBookings } from "../services/bookings";
import { handlePaymentCallback } from "../services/payments";
import { getTripOnSale, popularRoutes, searchTrips } from "../services/search";
import { recordSmsDelivery } from "../services/sms";
import { checkTicket } from "../services/tickets";
import { phoneSchema } from "./schemas";

// Ticketing (SRS 4): public trip search, checkout with Mobile Money, bookings and tickets, boarding
// checks, and the callbacks of the Mobile Money providers and the SMS gateway.

export const bookingRouter = Router();

const id = z.object({ id: z.uuid() });
const params = (req: Request) => req.valid.params as { id: string };

// ── Search (public) ──────────────────────────────────────────────────────────

const searchQuery = z.object({
  from: z.uuid(),
  to: z.uuid(),
  date: z.string().refine(isValidDateString, "Use YYYY-MM-DD").optional(),
});

bookingRouter.get("/trips/search", validate({ query: searchQuery }), async (req, res) => {
  const q = query<z.infer<typeof searchQuery>>(req);
  res.json(await searchTrips({ originId: q.from, destinationId: q.to, date: q.date }));
});

bookingRouter.get("/routes/popular", async (_req, res) => {
  res.json(await popularRoutes());
});

bookingRouter.get("/trips/:id", validate({ params: id }), async (req, res) => {
  res.json(await getTripOnSale(params(req).id));
});

// ── Checkout and bookings ────────────────────────────────────────────────────

const checkoutBody = z.object({
  tripId: z.uuid(),
  seats: z.number().int().min(1).max(20).default(1),
  payerPhone: phoneSchema,
  method: z.enum(["mtn", "airtel"]).optional(),
  passengerName: z.string().trim().min(2).max(120).nullable().optional(),
  passengerPhone: phoneSchema.nullable().optional(),
});

/** SRS 3.3: payment initiation requires an idempotency key, so a network retry never charges twice. */
function idempotencyKey(req: Request): string {
  const key = req.header("x-idempotency-key")?.trim();
  if (!key || !/^[\w.:-]{8,100}$/.test(key)) throw badRequest("IDEMPOTENCY_KEY_REQUIRED");
  return key;
}

bookingRouter.post(
  "/bookings",
  requireScope("bookings.self", "bookings.assisted"),
  rateLimit({ name: "checkout:ip" }),
  rateLimit({ name: "checkout:phone", key: byBodyField("payerPhone") }),
  validate({ body: checkoutBody }),
  async (req, res) => {
    const booking = await checkout(claimsOf(req), body(req), {
      idempotencyKey: idempotencyKey(req),
      locale: req.locale,
    });
    res.status(201).json(booking);
  },
);

bookingRouter.get("/bookings", requireAuth, async (req, res) => {
  res.json(await listBookings(claimsOf(req)));
});

bookingRouter.get("/bookings/:id", requireAuth, validate({ params: id }), async (req, res) => {
  res.json(await getBooking(claimsOf(req), params(req).id));
});

// ── Boarding verification (boarding.verify, SRS 2.2, 4.4) ────────────────────

bookingRouter.post(
  "/tickets/check",
  requireScope("boarding.verify"),
  validate({
    body: z.object({ code: z.string().trim().min(4).max(400), redeem: z.boolean().default(false) }),
  }),
  async (req, res) => {
    res.json(await checkTicket(claimsOf(req), body(req), req.ip ?? null));
  },
);

// ── Callbacks (public, SRS 7.1, 7.2) ─────────────────────────────────────────

/** With PAYMENT_WEBHOOK_SECRET set, callbacks must carry it (header or ?secret=). */
function assertWebhookSecret(req: Request): void {
  const secret = config.payments.webhookSecret;
  if (!secret) return;
  const given =
    req.header("x-webhook-secret") ?? (typeof req.query.secret === "string" ? req.query.secret : "");
  if (!safeEqual(given, secret)) throw forbidden();
}

const provider = z.object({ provider: z.enum(["mtn", "airtel"]) });

for (const method of ["post", "put"] as const) {
  bookingRouter[method]("/payments/callbacks/:provider", validate({ params: provider }), async (req, res) => {
    assertWebhookSecret(req);
    await handlePaymentCallback((req.valid.params as z.infer<typeof provider>).provider, req.body);
    res.status(200).json({ ok: true });
  });
}

// Africa's Talking delivery reports: id and status, form-encoded.
bookingRouter.post("/sms/delivery", async (req, res) => {
  assertWebhookSecret(req);
  const report = req.body as { id?: unknown; status?: unknown };
  if (typeof report.id === "string" && typeof report.status === "string") {
    await recordSmsDelivery(report.id, report.status);
  }
  res.status(200).json({ ok: true });
});

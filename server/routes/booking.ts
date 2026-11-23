import { type Request, Router } from "express";
import { z } from "zod";
import { isValidDateString } from "../../shared/time";
import { config } from "../config";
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
import { checkout, getBooking, getGuestBooking, guestCheckout, listBookings } from "../services/bookings";
import { handlePaymentCallback } from "../services/payments";
import { getTripOnSale, popularRoutes, searchTrips, tripDates } from "../services/search";
import { recordSmsDelivery } from "../services/sms";
import { checkTicket } from "../services/tickets";
import { assertWebhookSecret, idempotencyKey, phoneSchema } from "./schemas";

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

// The dates the search can offer for a route: every day with a trip on sale, earliest first.
const datesQuery = z.object({ from: z.uuid(), to: z.uuid() });

bookingRouter.get("/trips/dates", validate({ query: datesQuery }), async (req, res) => {
  const q = query<z.infer<typeof datesQuery>>(req);
  res.json(await tripDates({ originId: q.from, destinationId: q.to }));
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
  // One per seat, in seat order; a blank one means the booker's name.
  passengerNames: z
    .array(
      z.preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? null : v),
        z.string().trim().min(2).max(120).nullable(),
      ),
    )
    .max(20)
    .optional(),
  passengerPhone: phoneSchema.nullable().optional(),
});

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

// Booking without an account: the passenger is known by the number that pays, as on USSD.
bookingRouter.post(
  "/bookings/guest",
  rateLimit({ name: "checkout:ip" }),
  rateLimit({ name: "checkout:phone", key: byBodyField("payerPhone") }),
  validate({ body: checkoutBody }),
  async (req, res) => {
    const result = await guestCheckout(body(req), {
      idempotencyKey: idempotencyKey(req),
      locale: req.locale,
    });
    res.status(201).json(result);
  },
);

const guestLink = z.object({ token: z.string().trim().min(10).max(200) });

bookingRouter.get("/bookings/guest/:token", validate({ params: guestLink }), async (req, res) => {
  res.json(await getGuestBooking((req.valid.params as z.infer<typeof guestLink>).token));
});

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

const provider = z.object({ provider: z.enum(["mtn", "airtel"]) });

for (const method of ["post", "put"] as const) {
  bookingRouter[method]("/payments/callbacks/:provider", validate({ params: provider }), async (req, res) => {
    assertWebhookSecret(req, config.payments.webhookSecret);
    await handlePaymentCallback((req.valid.params as z.infer<typeof provider>).provider, req.body);
    res.status(200).json({ ok: true });
  });
}

// Africa's Talking delivery reports: id and status, form-encoded.
bookingRouter.post("/sms/delivery", async (req, res) => {
  assertWebhookSecret(req, config.payments.webhookSecret);
  const report = req.body as { id?: unknown; status?: unknown };
  if (typeof report.id === "string" && typeof report.status === "string") {
    await recordSmsDelivery(report.id, report.status);
  }
  res.status(200).json({ ok: true });
});

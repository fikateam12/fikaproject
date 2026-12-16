import { type Locale, SEAT_HOLD_SECONDS } from "../../shared/constants";
import { isLocale } from "../../shared/i18n";
import { maskPhone, networkOf } from "../../shared/money";
import type { BookingDTO, GuestBookingDTO } from "../../shared/types";
import { transaction } from "../db";
import { background } from "../lib/background";
import { randomCode, signGuestBooking, slugify, verifyGuestBooking } from "../lib/crypto";
import { ApiError, badRequest, conflict, forbidden, invalidField, notFound } from "../lib/errors";
import { companyLogoUrl } from "../lib/logos";
import { insertAuditLog } from "../models/audit";
import {
  type BookingChannel,
  type BookingRow,
  findBookingById,
  findBookingsFor,
  holdLowestSeats,
  insertBooking,
  insertBookingSeats,
} from "../models/bookings";
import { findPaymentByIdempotencyKey, insertPayment } from "../models/payments";
import { findTicketsByBooking, type TicketRow } from "../models/tickets";
import { findTripOnSale } from "../models/trips";
import { findOrCreatePassenger, findUserById } from "../models/users";
import { refreshPendingBooking, requestPayment } from "./payments";
import { getSettings } from "./settings";
import { ticketDTO } from "./tickets";
import type { AccessClaims } from "./tokens";

// Checkout (SRS 3.3, 4.2): one transaction locks the lowest-numbered free seats of the trip, holds
// them for 60 seconds under a new booking and records the payment; then the Mobile Money push goes
// out. Passengers book for themselves on the web; field agents book for walk-up passengers; USSD
// books for the phone that dials in. Retrying with the same X-Idempotency-Key returns the same
// booking and payment instead of charging twice.

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

export function bookingDTO(row: BookingRow, tickets: TicketRow[]): BookingDTO {
  return {
    id: row.id,
    reference: row.booking_reference,
    status: row.status,
    channel: row.channel,
    trip: {
      id: row.trip_id,
      company: {
        id: row.company_id,
        name: row.company_name,
        logoUrl: companyLogoUrl(row.company_id, row.company_logo),
      },
      origin: place(row.origin_id, row.origin_name),
      destination: place(row.dest_id, row.dest_name),
      departureAt: row.departure_time.toISOString(),
      arrivalAt: row.arrival_time?.toISOString() ?? null,
      plateNumber: row.plate_number,
    },
    seats: row.seat_numbers,
    passengerName: row.passenger_name,
    // Masked for everyone (SRS 8.3): tickets are shown at stations, and staff, agents and the passenger
    // don't need the full number once the booking exists.
    passengerPhone: row.passenger_phone ? maskPhone(row.passenger_phone) : null,
    priceRwf: row.price_rwf,
    totalRwf: row.total_amount_rwf,
    holdExpiresAt: row.status === "pending_payment" ? (row.hold_expires_at?.toISOString() ?? null) : null,
    payment: row.payment_provider
      ? {
          method: row.payment_provider,
          status: row.payment_status as NonNullable<BookingDTO["payment"]>["status"],
          failureReason: row.payment_failure,
        }
      : null,
    tickets: tickets.map(ticketDTO),
    createdAt: row.booked_at.toISOString(),
    confirmedAt: row.confirmed_at?.toISOString() ?? null,
  };
}

async function loadDTO(id: string): Promise<BookingDTO> {
  const row = await findBookingById(id);
  if (!row) throw notFound();
  return bookingDTO(row, await findTicketsByBooking(id));
}

export interface CheckoutInput {
  tripId: string;
  seats: number;
  /** The Mobile Money number that pays; its network picks MTN or Airtel unless `method` is given. */
  payerPhone: string;
  method?: "mtn" | "airtel";
  passengerName?: string | null;
  /** Each traveller's name, one per seat; a seat without one carries passengerName (or the booker's). */
  passengerNames?: (string | null)[];
  /** The traveller's number, for agent, desk and USSD bookings (passengers booking for themselves use theirs). */
  passengerPhone?: string | null;
}

/** Who travels and who books: the signed-in passenger, or the walk-up passenger of an agent or a desk. */
async function passengerFor(
  actor: AccessClaims | null,
  input: CheckoutInput,
  locale: Locale,
  guestChannel: "ussd" | "web" = "ussd",
): Promise<{
  userId: string;
  name: string | null;
  phone: string;
  language: string;
  channel: BookingChannel;
  agentId: string | null;
  staffId: string | null;
}> {
  if (actor?.typ === "user") {
    const user = await findUserById(actor.sub);
    if (!user) throw notFound();
    return {
      userId: user.id,
      name: input.passengerName?.trim() || user.full_name,
      phone: user.phone_number,
      language: isLocale(user.language) ? user.language : locale,
      channel: "web",
      agentId: null,
      staffId: null,
    };
  }
  const phone = input.passengerPhone ?? (actor ? null : input.payerPhone);
  if (!phone) throw invalidField("passengerPhone", "Give the passenger's phone number");
  const channel: BookingChannel = !actor ? guestChannel : actor.typ === "agent" ? "agent" : "desk";
  const name = input.passengerName?.trim() || null;
  const userId = await findOrCreatePassenger({
    phone,
    name,
    channel,
    agentId: actor?.typ === "agent" ? actor.sub : null,
  });
  return {
    userId,
    name,
    phone,
    language: locale,
    channel,
    agentId: actor?.typ === "agent" ? actor.sub : null,
    staffId: actor?.typ === "staff" ? actor.sub : null,
  };
}

/** The account that made a booking (or FIKA) may see it. */
function mayView(actor: AccessClaims, row: BookingRow): boolean {
  return (
    (actor.typ === "user" && row.user_id === actor.sub) ||
    (actor.typ === "agent" && row.agent_id === actor.sub) ||
    (actor.typ === "staff" && row.company_id === actor.cid) ||
    actor.typ === "admin"
  );
}

export interface CheckoutContext {
  idempotencyKey: string;
  locale: Locale;
  /** Answer before the Mobile Money API does: USSD must reply within 1.5 s (SRS 5.3, 8.1). */
  payInBackground?: boolean;
  /** Where a booking without an account comes from: USSD, or the web app's guest checkout. */
  channel?: "ussd" | "web";
}

export async function checkout(
  actor: AccessClaims | null,
  input: CheckoutInput,
  ctx: CheckoutContext,
): Promise<BookingDTO> {
  return loadDTO(await placeBooking(actor, input, ctx));
}

/** Holds the seats and sends the Mobile Money push; returns the booking's id. */
export async function placeBooking(
  actor: AccessClaims | null,
  input: CheckoutInput,
  ctx: CheckoutContext,
): Promise<string> {
  // A retried request (same key) gets the booking it already made. Both lookups go together: each
  // database round trip counts against USSD's 1.5 seconds.
  const [previous, trip] = await Promise.all([
    findPaymentByIdempotencyKey(ctx.idempotencyKey),
    findTripOnSale(input.tripId),
  ]);
  if (previous) {
    if (actor) {
      const row = await findBookingById(previous.booking_id);
      if (!row || !mayView(actor, row)) throw conflict("IDEMPOTENCY_KEY_REUSED");
    } else if (previous.phone_number !== input.payerPhone) {
      // Without an account, the paying number is what ties a retry to its booking.
      throw conflict("IDEMPOTENCY_KEY_REUSED");
    }
    return previous.booking_id;
  }

  const method = input.method ?? networkOf(input.payerPhone);
  if (!method) throw badRequest("PHONE_NOT_MOBILE_MONEY");
  if (networkOf(input.payerPhone) !== method) throw badRequest("PAYMENT_METHOD_MISMATCH");
  const { maxBookingSeats } = await getSettings();
  if (input.seats > maxBookingSeats)
    throw invalidField("seats", `At most ${maxBookingSeats} seats per booking`);
  if ((input.passengerNames?.length ?? 0) > input.seats)
    throw invalidField("passengerNames", "At most one name per seat");

  if (!trip) throw new ApiError(409, "TRIP_NOT_BOOKABLE");
  // A station desk sells its own company's trips only.
  if (actor?.typ === "staff" && trip.company_id !== actor.cid) throw new ApiError(409, "TRIP_NOT_BOOKABLE");
  const passenger = await passengerFor(actor, input, ctx.locale, ctx.channel);
  const reference = `BK-${randomCode(7)}`;
  const total = trip.price_rwf * input.seats;

  let created: { bookingId: string; paymentId: string };
  try {
    created = await transaction(async (client) => {
      const holdExpiresAt = new Date(Date.now() + SEAT_HOLD_SECONDS * 1000);
      const bookingId = await insertBooking(
        {
          reference,
          userId: passenger.userId,
          tripId: trip.id,
          seats: input.seats,
          totalRwf: total,
          holdExpiresAt,
          channel: passenger.channel,
          passengerName: passenger.name,
          passengerPhone: passenger.phone,
          language: passenger.language,
          agentId: passenger.agentId,
          staffId: passenger.staffId,
        },
        client,
      );
      const seats = await holdLowestSeats(trip.id, input.seats, bookingId, holdExpiresAt, client);
      // Rolls the whole checkout back (SRS 3.2): nothing is held and no booking remains.
      if (seats.length === 0)
        throw new ApiError(409, "TRIP_FULL", {
          seatsAvailable: trip.seats_total - trip.seats_booked - trip.seats_held,
        });
      // Seats come lowest number first: the first traveller gets the first seat.
      await insertBookingSeats(
        bookingId,
        seats.map((s) => s.bus_seat_id),
        seats.map((_, i) => input.passengerNames?.[i]?.trim() || passenger.name),
        client,
      );
      const paymentId = await insertPayment(
        {
          bookingId,
          provider: method,
          phone: input.payerPhone,
          amountRwf: total,
          idempotencyKey: ctx.idempotencyKey,
        },
        client,
      );
      // The booking and the Mobile Money request it starts (SRS 8.2): who booked, for how much, how.
      await insertAuditLog(
        {
          actorType: actor ? actor.typ : "user",
          actorId: actor ? actor.sub : passenger.userId,
          action: "booking.create",
          entityType: "booking",
          entityId: bookingId,
          newData: {
            reference,
            tripId: trip.id,
            seats: input.seats,
            amountRwf: total,
            channel: passenger.channel,
            payment: method,
          },
        },
        client,
      );
      return { bookingId, paymentId };
    });
  } catch (err) {
    // Two requests with the same key at the same moment: the second one gets the first one's booking.
    if ((err as { constraint?: string }).constraint === "payments_idempotency_key") {
      return placeBooking(actor, input, ctx);
    }
    throw err;
  }

  const push = requestPayment({
    paymentId: created.paymentId,
    bookingId: created.bookingId,
    method,
    phone: input.payerPhone,
    amountRwf: total,
    reference,
  });
  if (ctx.payInBackground) {
    // An unanswered push leaves the booking pending; its seats are freed after 60 seconds.
    background(`Mobile Money push failed (booking ${created.bookingId})`, push);
  } else {
    await push;
  }
  return created.bookingId;
}

/**
 * Books from the web app without an account: the passenger is known by the number that pays, as on
 * USSD, and gets the tickets by SMS. The answer carries the link that follows the booking.
 */
export async function guestCheckout(input: CheckoutInput, ctx: CheckoutContext): Promise<GuestBookingDTO> {
  const id = await placeBooking(null, input, { ...ctx, channel: "web" });
  return { booking: await loadDTO(id), token: signGuestBooking(id) };
}

/** A booking made without an account, opened with the link its checkout returned. */
export async function getGuestBooking(token: string): Promise<BookingDTO> {
  const id = verifyGuestBooking(token);
  let row = id ? await findBookingById(id) : null;
  if (!id || !row) throw notFound();
  if (await refreshPendingBooking(row)) row = (await findBookingById(id)) ?? row;
  return bookingDTO(row, await findTicketsByBooking(id));
}

export async function getBooking(actor: AccessClaims, id: string): Promise<BookingDTO> {
  let row = await findBookingById(id);
  if (!row || !mayView(actor, row)) throw notFound();
  // The payment screen asks every 2 seconds: its answer is due now, not at the next background run.
  if (await refreshPendingBooking(row)) row = (await findBookingById(id)) ?? row;
  return bookingDTO(row, await findTicketsByBooking(id));
}

/** A passenger's own bookings, or a field agent's assisted ones. */
export async function listBookings(actor: AccessClaims): Promise<BookingDTO[]> {
  if (actor.typ !== "user" && actor.typ !== "agent") throw forbidden("NO_BOOKING_LIST");
  const rows = await findBookingsFor(
    actor.typ === "user" ? { userId: actor.sub } : { agentId: actor.sub },
    50,
  );
  return Promise.all(rows.map(async (row) => bookingDTO(row, await findTicketsByBooking(row.id))));
}

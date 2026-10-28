import crypto from "node:crypto";
import { TIME_ZONE } from "../../shared/constants";
import { isLocale } from "../../shared/i18n";
import { getTranslator } from "../../shared/i18n/catalog";
import { formatRwf, maskPhone } from "../../shared/money";
import { kigaliDate } from "../../shared/time";
import type { BoardingDTO, TicketCheckDTO, TicketDTO } from "../../shared/types";
import { type Queryable, transaction } from "../db";
import { randomCode, signTicket, verifyTicket as verifyTicketToken } from "../lib/crypto";
import { companyLogoUrl } from "../lib/logos";
import { insertAuditLog } from "../models/audit";
import { findBookingById } from "../models/bookings";
import {
  boardTicket,
  findTicketForCheck,
  findTicketsByBooking,
  findUnticketedSeats,
  insertTicket,
  insertTicketScan,
  redeemTicket,
  type TicketRow,
} from "../models/tickets";
import { sendTextMessage } from "./sms";
import type { AccessClaims } from "./tokens";

// Tickets (SRS 4.4): one per seat, with a ticket ID (FK-89A2B), a validation code (89A2B) and a
// signed QR token, sent by SMS in the agency's format (SRS 7.2). A ticket is redeemed once; looking
// up a redeemed ticket again raises the anti-duplication alert.

export function ticketDTO(row: TicketRow): TicketDTO {
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    validationCode: row.validation_code,
    seatNumber: row.seat_number,
    passengerName: row.passenger_name,
    qrToken: row.qr_code,
    redeemedAt: row.redeemed_at?.toISOString() ?? null,
  };
}

/** Creates the booking's missing tickets, drawing new codes when one is already taken. */
export async function issueTickets(bookingId: string, q: Queryable): Promise<void> {
  for (const seat of await findUnticketedSeats(bookingId, q)) {
    let issued = false;
    for (let tries = 0; tries < 8 && !issued; tries++) {
      const code = randomCode(5);
      const id = crypto.randomUUID();
      issued = await insertTicket(
        {
          id,
          bookingId,
          seatId: seat.id,
          ticketCode: `FK-${code}`,
          validationCode: code,
          qrCode: signTicket(id),
        },
        q,
      );
    }
    if (!issued) throw new Error("Could not draw a free ticket code");
  }
}

const smsDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const smsTime = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

/** One SMS receipt per ticket, in the passenger's language (SRS 7.2 template). */
export async function sendTicketReceipts(bookingId: string): Promise<void> {
  const booking = await findBookingById(bookingId);
  if (!booking?.passenger_phone) return;
  const t = getTranslator(isLocale(booking.language) ? booking.language : "rw");
  for (const ticket of await findTicketsByBooking(bookingId)) {
    const body = t("notifications.ticketSms", {
      operator: booking.company_name,
      from: booking.origin_name,
      to: booking.dest_name,
      date: smsDate.format(booking.departure_time),
      time: smsTime.format(booking.departure_time),
      seat: ticket.seat_number,
      plate: booking.plate_number,
      fare: formatRwf(booking.price_rwf),
      ticketCode: ticket.ticket_code,
      validationCode: ticket.validation_code,
    });
    await sendTextMessage({
      to: booking.passenger_phone,
      purpose: "ticket",
      body,
      language: booking.language,
      bookingId,
    });
  }
}

/**
 * Boarding at the bus (SRS 2.2 "Boarding Verification"): a paid ticket of the staff member's company
 * for a trip leaving today boards once; a second attempt answers already_boarded.
 */
export async function boardPassenger(
  actor: AccessClaims,
  input: { code: string },
  ip: string | null,
): Promise<BoardingDTO> {
  const value = input.code.trim();
  const lookup = value.startsWith("FKT1.") ? { id: verifyTicketToken(value) ?? undefined } : { code: value };
  if (!lookup.id && !lookup.code) return { result: "invalid", boardedAt: null, ticket: null };

  return transaction(async (client) => {
    const row = await findTicketForCheck(lookup, client);
    if (!row) return { result: "invalid", boardedAt: null, ticket: null };
    if (!actor.scp.includes("companies.onboard") && actor.cid !== row.company_id) {
      return { result: "not_your_company", boardedAt: null, ticket: null };
    }
    const ticket = {
      ...ticketDTO(row),
      companyName: row.company_name,
      companyLogoUrl: companyLogoUrl(row.company_id, row.company_logo),
      origin: row.origin_name,
      destination: row.dest_name,
      departureAt: row.departure_time.toISOString(),
      plateNumber: row.plate_number,
      fareRwf: row.fare_rwf,
      passengerPhone: row.passenger_phone ? maskPhone(row.passenger_phone) : null,
    };
    let result: BoardingDTO["result"] = "boarded";
    let boardedAt = row.boarded_at;
    if (row.booking_status !== "confirmed") result = "not_paid";
    else if (kigaliDate(row.departure_time) !== kigaliDate()) result = "wrong_day";
    else if (row.boarded_at) result = "already_boarded";
    else if (await boardTicket(row.id, client)) boardedAt = new Date();
    else result = "already_boarded";

    await insertTicketScan(
      {
        ticketId: row.id,
        result: result === "boarded" ? "boarded" : result,
        staffId: actor.typ === "staff" ? actor.sub : null,
        adminId: actor.typ === "admin" ? actor.sub : null,
        locationId: actor.sid ?? null,
      },
      client,
    );
    if (result === "boarded") {
      await insertAuditLog(
        {
          actorType: actor.typ,
          actorId: actor.sub,
          action: "ticket.board",
          entityType: "ticket",
          entityId: row.id,
          newData: { ticketCode: row.ticket_code },
          ip,
        },
        client,
      );
    }
    return { result, boardedAt: boardedAt?.toISOString() ?? null, ticket };
  });
}

/**
 * Boarding verification (SRS 2.2, 4.4) by validation code, ticket ID or QR token. Staff only see
 * their own company's tickets. With `redeem`, a valid ticket is marked used; any later lookup
 * answers ALREADY REDEEMED.
 */
export async function checkTicket(
  actor: AccessClaims,
  input: { code: string; redeem: boolean },
  ip: string | null,
): Promise<TicketCheckDTO> {
  const value = input.code.trim();
  const lookup = value.startsWith("FKT1.") ? { id: verifyTicketToken(value) ?? undefined } : { code: value };
  if (!lookup.id && !lookup.code) return { result: "invalid", redeemed: false, ticket: null };

  return transaction(async (client) => {
    const row = await findTicketForCheck(lookup, client);
    if (!row) return { result: "invalid", redeemed: false, ticket: null };
    const everyCompany = actor.scp.includes("companies.onboard");
    const ticket = {
      ...ticketDTO(row),
      companyName: row.company_name,
      companyLogoUrl: companyLogoUrl(row.company_id, row.company_logo),
      origin: row.origin_name,
      destination: row.dest_name,
      departureAt: row.departure_time.toISOString(),
      plateNumber: row.plate_number,
      fareRwf: row.fare_rwf,
      passengerPhone: row.passenger_phone ? maskPhone(row.passenger_phone) : null,
    };
    if (!everyCompany && actor.cid !== row.company_id) {
      return { result: "not_your_company", redeemed: false, ticket: null };
    }

    let result: TicketCheckDTO["result"] = "valid";
    let redeemed = false;
    if (row.booking_status !== "confirmed") result = "not_paid";
    else if (row.is_used) result = "already_redeemed";
    else if (input.redeem) {
      redeemed = await redeemTicket(row.id, client);
      if (!redeemed) result = "already_redeemed";
    }
    await insertTicketScan(
      {
        ticketId: row.id,
        result: redeemed ? "redeemed" : result,
        staffId: actor.typ === "staff" ? actor.sub : null,
        adminId: actor.typ === "admin" ? actor.sub : null,
        locationId: actor.sid ?? null,
      },
      client,
    );
    if (redeemed) {
      await insertAuditLog(
        {
          actorType: actor.typ,
          actorId: actor.sub,
          action: "ticket.redeem",
          entityType: "ticket",
          entityId: row.id,
          newData: { ticketCode: row.ticket_code, bookingId: row.booking_id },
          ip,
        },
        client,
      );
    }
    const redeemedAt = redeemed ? new Date().toISOString() : ticket.redeemedAt;
    return { result, redeemed, ticket: { ...ticket, redeemedAt } };
  });
}

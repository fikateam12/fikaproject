import { offlineSaleDigestInput } from "../../shared/desk";
import { isLocale } from "../../shared/i18n";
import { maskPhone } from "../../shared/money";
import { addDays, kigaliDate, kigaliDayRange } from "../../shared/time";
import type {
  CashEntryDTO,
  CompanyCashDTO,
  CompanyTripDTO,
  DeskConflictDTO,
  DeskLedgerDTO,
  DeskReconciliationDTO,
  DeskSaleResultDTO,
  GlobalCashDTO,
} from "../../shared/types";
import { transaction } from "../db";
import { background } from "../lib/background";
import { randomCode, sha256, slugify } from "../lib/crypto";
import { toCsv } from "../lib/csv";
import { ApiError, badRequest, forbidden, invalidField, notFound } from "../lib/errors";
import { insertAuditLog } from "../models/audit";
import { findBookingById, holdLowestSeats, insertBooking, insertBookingSeats } from "../models/bookings";
import {
  type ConflictRow,
  findCompanyDeskCash,
  findCompanyLedger,
  findConflictByClientId,
  findConflictById,
  findGlobalCash,
  findLedgerEntries,
  findOpenConflicts,
  findReconciliation,
  insertConflict,
  insertLedgerEntry,
  insertReconciliation,
  type LedgerEntryRow,
  openLedgerDay,
  type ReconciliationRow,
  resolveConflict,
  sumLedger,
} from "../models/desk";
import { findLocationById } from "../models/locations";
import { findPaymentById, findPaymentByIdempotencyKey, insertPayment } from "../models/payments";
import { findTicketsByBooking, redeemBookingTickets } from "../models/tickets";
import { findCompanyTrips, findTripById } from "../models/trips";
import { findOrCreatePassenger, findUserById } from "../models/users";
import { bookingDTO } from "./bookings";
import { confirmPaidBooking } from "./payments";
import { getSettings } from "./settings";
import { sendTicketReceipts } from "./tickets";
import { tripDTO } from "./timetables";
import { type AccessClaims, branchOf } from "./tokens";

// The station desk (SRS 2.1): a bus company cashier sells its trips leaving from their bus park for
// cash, hands paper tickets over, and closes the day by counting the cash against the ledger. Every
// cash sale is booked like any other (lowest free seats, under row locks, SRS 3.3) and adds an entry
// to the append-only cash ledger in the same transaction (SRS 8.2). Sales made while the desk was
// offline arrive later in recorded order (SRS 3.5); one that finds the bus full is kept as a conflict,
// its cash still in the ledger, until the cashier refunds the passenger.

/** How long a desk may stay offline and still sync its sales. */
const OFFLINE_MAX_AGE_MS = 7 * 86_400_000;

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

interface Desk {
  staffId: string;
  companyId: string;
  stationId: string;
}

/** The cashier's company and bus park, from the access token. */
function deskOf(actor: AccessClaims): Desk {
  if (actor.typ !== "staff" || !actor.cid) throw forbidden("FORBIDDEN", { needed: ["tickets.cash"] });
  if (!actor.sid) throw forbidden("NO_STATION");
  return { staffId: actor.sub, companyId: actor.cid, stationId: actor.sid };
}

function reconciliationDTO(row: ReconciliationRow): DeskReconciliationDTO {
  return {
    date: row.business_date,
    expectedRwf: row.expected_rwf,
    countedRwf: row.counted_rwf,
    differenceRwf: row.difference_rwf,
    note: row.note,
    closedAt: row.closed_at.toISOString(),
  };
}

function conflictDTO(row: ConflictRow): DeskConflictDTO {
  return {
    id: row.id,
    trip: {
      id: row.trip_id,
      departureAt: row.departure_time.toISOString(),
      origin: place(row.origin_id, row.origin_name),
      destination: place(row.dest_id, row.dest_name),
    },
    seats: row.seats,
    passengerName: row.passenger_name,
    passengerPhone: maskPhone(row.passenger_phone),
    amountRwf: row.amount_rwf,
    reason: row.reason as DeskConflictDTO["reason"],
    recordedAt: row.recorded_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    resolution: row.resolution as DeskConflictDTO["resolution"],
  };
}

function entryDTO(row: LedgerEntryRow): CashEntryDTO {
  return {
    id: row.id,
    type: row.entry_type,
    amountRwf: row.amount_rwf,
    bookingReference: row.booking_reference,
    parcelCode: row.parcel_code,
    passengerName: row.passenger_name,
    seats: row.seat_numbers ?? [],
    offline: !!row.offline_client_id,
    recordedAt: row.recorded_at.toISOString(),
  };
}

/** Today's (or a given day's) departures from the cashier's bus park, with seat occupancy. */
export async function listDeskTrips(actor: AccessClaims, date?: string): Promise<CompanyTripDTO[]> {
  const desk = deskOf(actor);
  const { start, end } = kigaliDayRange(date ?? kigaliDate());
  const rows = await findCompanyTrips({
    companyId: desk.companyId,
    originId: desk.stationId,
    from: start,
    to: end,
  });
  return rows.map(tripDTO);
}

export interface CashSaleInput {
  tripId: string;
  seats: number;
  passengerPhone: string;
  passengerName: string | null;
  /** Each traveller's name, one per seat; a seat without one carries passengerName. */
  passengerNames?: (string | null)[];
  /** Present when the sale was recorded while the desk was offline and is being synced now. */
  offline?: { recordedAt: Date; amountRwf: number; clientHash: string } | null;
}

class NoSeats extends Error {}

/** A cash ticket sale at the desk (SRS 2.2 "Issue Cash Ticket"). */
export async function sellForCash(
  actor: AccessClaims,
  input: CashSaleInput,
  ctx: { idempotencyKey: string; ip: string | null },
): Promise<DeskSaleResultDTO> {
  const desk = deskOf(actor);
  const offline = input.offline ?? null;
  if ((input.passengerNames?.length ?? 0) > input.seats) {
    throw invalidField("passengerNames", "At most one name per seat");
  }

  // A retried request or a sale synced twice returns what the first attempt produced.
  const previous = await findPaymentByIdempotencyKey(ctx.idempotencyKey);
  if (previous) return issued(desk, previous.booking_id);
  const conflict = await findConflictByClientId(ctx.idempotencyKey);
  if (conflict) {
    if (conflict.staff_id !== desk.staffId) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED");
    return { status: "conflict", conflict: conflictDTO(conflict) };
  }

  const recordedAt = offline?.recordedAt ?? new Date();
  if (offline) {
    const expected = sha256(
      offlineSaleDigestInput({
        clientId: ctx.idempotencyKey,
        tripId: input.tripId,
        seats: input.seats,
        passengerPhone: input.passengerPhone,
        amountRwf: offline.amountRwf,
        recordedAt: offline.recordedAt.toISOString(),
        passengerName: input.passengerName,
        passengerNames: input.passengerNames,
      }),
    );
    const age = Date.now() - recordedAt.getTime();
    if (expected !== offline.clientHash || age < -5 * 60_000 || age > OFFLINE_MAX_AGE_MS) {
      throw badRequest("OFFLINE_SALE_INVALID");
    }
  } else if (await findReconciliation(desk.staffId, kigaliDate())) {
    throw new ApiError(409, "DESK_CLOSED");
  }

  const trip = await findTripById(input.tripId);
  if (!trip || trip.company_id !== desk.companyId) throw notFound();
  if (trip.origin_id !== desk.stationId) throw new ApiError(409, "NOT_YOUR_STATION");
  // Online, a trip that left can't be sold; offline, what counts is whether it had left when sold.
  const onSale =
    (trip.status === "scheduled" || trip.status === "boarding") && trip.departure_time > recordedAt;
  // The fare is the server's: an offline sale must have taken exactly the trip's fare for its seats.
  const fareRwf = trip.price_rwf * input.seats;
  const amountRwf = offline?.amountRwf ?? fareRwf;
  const wrongAmount = !!offline && offline.amountRwf !== fareRwf;

  if (!onSale && !offline) throw new ApiError(409, "TRIP_NOT_BOOKABLE");
  if (onSale && !wrongAmount) {
    try {
      return await bookCashSale(desk, input, {
        trip,
        amountRwf,
        recordedAt,
        offline,
        key: ctx.idempotencyKey,
      });
    } catch (err) {
      if (!(err instanceof NoSeats)) throw err;
      if (!offline) throw new ApiError(409, "TRIP_FULL");
    }
  }
  return recordConflict(actor, desk, input, {
    tripId: trip.id,
    amountRwf,
    recordedAt,
    clientHash: offline?.clientHash ?? null,
    key: ctx.idempotencyKey,
    reason: !onSale ? "trip_not_on_sale" : wrongAmount ? "amount_mismatch" : "trip_full",
    ip: ctx.ip,
  });
}

async function issued(desk: Desk, bookingId: string): Promise<DeskSaleResultDTO> {
  const row = await findBookingById(bookingId);
  if (!row || row.staff_id !== desk.staffId) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED");
  return { status: "issued", booking: bookingDTO(row, await findTicketsByBooking(row.id)) };
}

async function bookCashSale(
  desk: Desk,
  input: CashSaleInput,
  sale: {
    trip: NonNullable<Awaited<ReturnType<typeof findTripById>>>;
    amountRwf: number;
    recordedAt: Date;
    offline: CashSaleInput["offline"];
    key: string;
  },
): Promise<DeskSaleResultDTO> {
  const { commission } = await getSettings();
  const bookingId = await transaction(async (client) => {
    const userId = await findOrCreatePassenger(
      { phone: input.passengerPhone, name: input.passengerName, channel: "desk" },
      client,
    );
    const language = (await findUserById(userId, client))?.language;
    // Paid on the spot: the hold only lasts for this transaction.
    const holdUntil = new Date(Date.now() + 60_000);
    const id = await insertBooking(
      {
        reference: `BK-${randomCode(7)}`,
        userId,
        tripId: sale.trip.id,
        seats: input.seats,
        totalRwf: sale.amountRwf,
        holdExpiresAt: holdUntil,
        channel: "desk",
        passengerName: input.passengerName,
        passengerPhone: input.passengerPhone,
        language: isLocale(language) ? language : "rw",
        agentId: null,
        staffId: desk.staffId,
      },
      client,
    );
    const seats = await holdLowestSeats(sale.trip.id, input.seats, id, holdUntil, client);
    if (seats.length === 0) throw new NoSeats();
    await insertBookingSeats(
      id,
      seats.map((s) => s.bus_seat_id),
      seats.map((_, i) => input.passengerNames?.[i]?.trim() || input.passengerName),
      client,
    );
    const paymentId = await insertPayment(
      {
        bookingId: id,
        provider: "cash",
        phone: input.passengerPhone,
        amountRwf: sale.amountRwf,
        idempotencyKey: sale.key,
      },
      client,
    );
    const payment = await findPaymentById(paymentId, client);
    if (!payment) throw new Error("Payment vanished");
    await confirmPaidBooking(
      {
        bookingId: id,
        payment,
        commission,
        source: sale.offline ? "desk-offline" : "desk",
        actor: { type: "staff", id: desk.staffId },
      },
      client,
    );
    // The cashier hands the paper tickets over with the sale.
    await redeemBookingTickets(id, client);
    if (sale.offline) {
      await client.query("update bookings set offline_recorded_at = $2 where id = $1", [id, sale.recordedAt]);
    }
    await insertLedgerEntry(
      {
        ...desk,
        businessDate: await openLedgerDay(desk.staffId, sale.recordedAt, client),
        type: "ticket_sale",
        amountRwf: sale.amountRwf,
        bookingId: id,
        offlineClientId: sale.offline ? sale.key : null,
        clientHash: sale.offline?.clientHash ?? null,
        recordedAt: sale.recordedAt,
      },
      client,
    );
    return id;
  });
  background("Desk receipts not queued", sendTicketReceipts(bookingId));
  return issued(desk, bookingId);
}

async function recordConflict(
  actor: AccessClaims,
  desk: Desk,
  input: CashSaleInput,
  c: {
    tripId: string;
    amountRwf: number;
    recordedAt: Date;
    clientHash: string | null;
    key: string;
    reason: DeskConflictDTO["reason"];
    ip: string | null;
  },
): Promise<DeskSaleResultDTO> {
  const id = await transaction(async (client) => {
    const conflictId = await insertConflict(
      {
        ...desk,
        tripId: c.tripId,
        seats: input.seats,
        passengerName: input.passengerName,
        passengerPhone: input.passengerPhone,
        amountRwf: c.amountRwf,
        offlineClientId: c.key,
        clientHash: c.clientHash,
        recordedAt: c.recordedAt,
        reason: c.reason,
      },
      client,
    );
    // The cash was taken, so it is a liability of the desk until refunded.
    await insertLedgerEntry(
      {
        ...desk,
        businessDate: await openLedgerDay(desk.staffId, c.recordedAt, client),
        type: "ticket_sale",
        amountRwf: c.amountRwf,
        conflictId,
        offlineClientId: c.key,
        clientHash: c.clientHash,
        recordedAt: c.recordedAt,
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: actor.sub,
        action: "desk.offline_conflict",
        entityType: "desk_sale_conflict",
        entityId: conflictId,
        newData: {
          tripId: c.tripId,
          seats: input.seats,
          amountRwf: c.amountRwf,
          reason: c.reason,
          channel: "desk-cash",
        },
        ip: c.ip,
      },
      client,
    );
    return conflictId;
  });
  return { status: "conflict", conflict: conflictDTO((await findConflictById(id)) as ConflictRow) };
}

/** Gives the cash of an unseated offline sale back to the passenger (a negative ledger entry). */
export async function refundConflict(
  actor: AccessClaims,
  id: string,
  ip: string | null,
): Promise<DeskConflictDTO> {
  const desk = deskOf(actor);
  await transaction(async (client) => {
    const conflict = await findConflictById(id, client);
    if (!conflict || conflict.company_id !== desk.companyId || conflict.station_id !== desk.stationId) {
      throw notFound();
    }
    if (!(await resolveConflict(id, desk.staffId, client))) throw new ApiError(409, "INVALID_STATE");
    await insertLedgerEntry(
      {
        ...desk,
        businessDate: kigaliDate(),
        type: "refund",
        amountRwf: -conflict.amount_rwf,
        conflictId: id,
        recordedAt: new Date(),
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: actor.sub,
        action: "desk.refund",
        entityType: "desk_sale_conflict",
        entityId: id,
        newData: { amountRwf: conflict.amount_rwf, channel: "desk-cash" },
        ip,
      },
      client,
    );
  });
  return conflictDTO((await findConflictById(id)) as ConflictRow);
}

/** The cashier's own desk on a day (SRS 2.2 "View Station Cash Reconciliation: own desk"). */
export async function deskLedger(actor: AccessClaims, date?: string): Promise<DeskLedgerDTO> {
  const desk = deskOf(actor);
  const day = date ?? kigaliDate();
  const [entries, totals, reconciliation, conflicts, station] = await Promise.all([
    findLedgerEntries(desk.staffId, day),
    sumLedger(desk.staffId, day),
    findReconciliation(desk.staffId, day),
    findOpenConflicts(desk.staffId),
    findLocationById(desk.stationId),
  ]);
  return {
    date: day,
    station: place(desk.stationId, station?.name ?? ""),
    entries: entries.map(entryDTO),
    totals: {
      salesRwf: totals.sales,
      parcelsRwf: totals.parcels,
      refundsRwf: totals.refunds,
      expectedRwf: totals.sales + totals.parcels - totals.refunds,
      tickets: totals.tickets,
    },
    reconciliation: reconciliation ? reconciliationDTO(reconciliation) : null,
    openConflicts: conflicts.map(conflictDTO),
  };
}

/** End of day: the cashier declares the cash counted; the difference with the ledger is kept. */
export async function closeDesk(
  actor: AccessClaims,
  input: { date: string; countedRwf: number; note: string | null },
  ip: string | null,
): Promise<DeskLedgerDTO> {
  const desk = deskOf(actor);
  if (input.date > kigaliDate()) throw badRequest();
  await transaction(async (client) => {
    if (await findReconciliation(desk.staffId, input.date, client))
      throw new ApiError(409, "DAY_ALREADY_CLOSED");
    const totals = await sumLedger(desk.staffId, input.date, client);
    // Parcel fees paid in cash are in the drawer too (SRS 8.2).
    const expectedRwf = totals.sales + totals.parcels - totals.refunds;
    await insertReconciliation(
      { ...desk, date: input.date, expectedRwf, countedRwf: input.countedRwf, note: input.note },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: actor.sub,
        action: "desk.close",
        entityType: "desk_reconciliation",
        entityId: null,
        newData: {
          date: input.date,
          expectedRwf,
          countedRwf: input.countedRwf,
          differenceRwf: input.countedRwf - expectedRwf,
        },
        ip,
      },
      client,
    );
  });
  return deskLedger(actor, input.date);
}

// ── The operator's and FIKA's views ─────────────────────────────────────────

/** Every desk of the operator's company on a day (SRS 2.2 "View Station Cash Reconciliation: company"). */
export async function companyCash(actor: AccessClaims, date?: string): Promise<CompanyCashDTO> {
  if (!actor.cid) throw forbidden("NO_COMPANY");
  const day = date ?? kigaliDate();
  // A branch manager sees the desks of their branch only.
  const branch = branchOf(actor);
  const rows = (await findCompanyDeskCash(actor.cid, day)).filter((r) => !branch || r.station_id === branch);
  const desks = rows.map((r) => ({
    station: place(r.station_id, r.station_name),
    cashier: { id: r.staff_id, name: r.staff_name },
    salesRwf: r.sales_rwf,
    parcelsRwf: r.parcels_rwf,
    refundsRwf: r.refunds_rwf,
    expectedRwf: r.sales_rwf + r.parcels_rwf - r.refunds_rwf,
    tickets: r.tickets,
    reconciliation:
      r.closed_at && r.expected_rwf !== null && r.counted_rwf !== null && r.difference_rwf !== null
        ? {
            date: day,
            expectedRwf: r.expected_rwf,
            countedRwf: r.counted_rwf,
            differenceRwf: r.difference_rwf,
            note: r.note,
            closedAt: r.closed_at.toISOString(),
          }
        : null,
  }));
  const sum = (pick: (d: (typeof desks)[number]) => number) => desks.reduce((total, d) => total + pick(d), 0);
  return {
    date: day,
    desks,
    totals: {
      salesRwf: sum((d) => d.salesRwf),
      parcelsRwf: sum((d) => d.parcelsRwf),
      refundsRwf: sum((d) => d.refundsRwf),
      expectedRwf: sum((d) => d.expectedRwf),
      differenceRwf: sum((d) => d.reconciliation?.differenceRwf ?? 0),
    },
  };
}

/** The company's cash ledger between two days as CSV (SRS 2.1 "company-wide financial export"). */
export async function companyCashCsv(actor: AccessClaims, from: string, to: string): Promise<string> {
  if (!actor.cid) throw forbidden("NO_COMPANY");
  if (to < from || addDays(from, 92) < to) throw badRequest();
  const rows = await findCompanyLedger(actor.cid, from, to, undefined, branchOf(actor));
  return toCsv([
    ["date", "bus_park", "cashier", "type", "amount_rwf", "booking", "parcel", "sold_offline", "recorded_at"],
    ...rows.map((r) => [
      r.business_date,
      r.station_name,
      r.staff_name,
      r.entry_type,
      r.amount_rwf,
      r.booking_reference,
      r.parcel_code,
      r.offline ? "yes" : "no",
      r.recorded_at.toISOString(),
    ]),
  ]);
}

/** Desk cash of every company on a day (SRS 2.2 "View Station Cash Reconciliation: global"). */
export async function globalCash(date?: string): Promise<GlobalCashDTO> {
  const day = date ?? kigaliDate();
  const rows = await findGlobalCash(day);
  return {
    date: day,
    companies: rows.map((r) => ({
      company: { id: r.company_id, name: r.company_name },
      salesRwf: r.sales_rwf,
      parcelsRwf: r.parcels_rwf,
      refundsRwf: r.refunds_rwf,
      desks: r.desks,
      desksClosed: r.desks_closed,
      differenceRwf: r.difference_rwf,
    })),
  };
}

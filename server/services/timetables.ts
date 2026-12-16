import { addDays, kigaliDate, kigaliDateTime, kigaliDayRange, kigaliWeekday } from "../../shared/time";
import type { CompanyTripDTO, TimetableDTO } from "../../shared/types";
import { db, type Queryable, transaction } from "../db";
import { slugify } from "../lib/crypto";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import { errorFields, logger } from "../lib/logger";
import { insertAuditLog } from "../models/audit";
import { findRouteById, type RouteRow } from "../models/routes";
import {
  findRunnableTimetables,
  findTimetableById,
  findTimetablesByCompany,
  insertTimetable,
  type TimetableRow,
  updateTimetable,
} from "../models/timetables";
import {
  cancelTrip,
  countTripBookings,
  deleteOpenFutureTrips,
  findCompanyTrips,
  findOverlappingTrips,
  findTimetableDepartures,
  findTripById,
  insertTrip,
  type TripRow,
} from "../models/trips";
import { companyOf, ownBus, ownDriver } from "./fleet";
import { assertWithinCap, ownRoute } from "./routes";
import { type AccessClaims, branchOf } from "./tokens";

// Timetables and trips (SRS 4.1). A timetable is a recurring departure (time, weekdays, bus,
// driver); trips are generated from it for the next two weeks, each with its own seat inventory.
// Operators can also add express trips. A bus or a driver is never on two trips at once.

/** How far ahead trips are generated from timetables. */
export const HORIZON_DAYS = 14;

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

export function timetableDTO(row: TimetableRow): TimetableDTO {
  return {
    id: row.id,
    route: {
      id: row.route_id,
      origin: place(row.origin_id, row.origin_name),
      destination: place(row.dest_id, row.dest_name),
      priceRwf: row.price_rwf,
    },
    departureTime: row.departure_time,
    daysOfWeek: [...row.days_of_week].map(Number),
    bus: { id: row.bus_id, plateNumber: row.plate_number, totalSeats: row.total_seats },
    driver: { id: row.driver_id, name: row.driver_name },
    active: row.is_active,
  };
}

export function tripDTO(row: TripRow): CompanyTripDTO {
  return {
    id: row.id,
    route: {
      id: row.route_id,
      origin: place(row.origin_id, row.origin_name),
      destination: place(row.dest_id, row.dest_name),
    },
    departureAt: row.departure_time.toISOString(),
    arrivalAt: row.arrival_time?.toISOString() ?? null,
    status: row.status,
    priceRwf: row.price_rwf,
    bus: { id: row.bus_id, plateNumber: row.plate_number },
    driver: { id: row.driver_id, name: row.driver_name },
    timetableId: row.schedule_id,
    seats: {
      total: row.seats_total,
      booked: row.seats_booked,
      held: row.seats_held,
      available: row.seats_total - row.seats_booked - row.seats_held,
    },
    cancelReason: row.cancel_reason,
  };
}

/** Future departures of a timetable within the horizon (days are ISO weekdays, 1 = Monday). */
export function upcomingDepartures(daysOfWeek: string, time: string, now = new Date()): Date[] {
  const today = kigaliDate(now);
  const out: Date[] = [];
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const day = addDays(today, i);
    const weekday = kigaliWeekday(day) || 7;
    const departure = kigaliDateTime(day, time);
    if (daysOfWeek.includes(String(weekday)) && departure > now) out.push(departure);
  }
  return out;
}

const arrivalOf = (departure: Date, minutes: number) => new Date(departure.getTime() + minutes * 60_000);

/**
 * How long a trip on the route takes. A route can be saved without one, but nothing is scheduled on
 * it then: without an end time, the same bus or driver could be given a second trip before the
 * first is over.
 */
function durationOf(route: RouteRow): number {
  if (route.est_minutes === null) throw new ApiError(409, "ROUTE_DURATION_REQUIRED", { field: "routeId" });
  return route.est_minutes;
}

/** 409 when the bus or the driver already has a trip overlapping this one. */
async function assertFree(
  trip: {
    busId: string;
    driverId: string;
    departure: Date;
    minutes: number;
    excludeScheduleId?: string;
  },
  q: Queryable,
): Promise<void> {
  const [clash] = await findOverlappingTrips(
    {
      busId: trip.busId,
      driverId: trip.driverId,
      from: trip.departure,
      to: arrivalOf(trip.departure, trip.minutes),
      excludeScheduleId: trip.excludeScheduleId,
    },
    q,
  );
  if (clash) {
    const code = clash.bus_id === trip.busId ? "BUS_BUSY" : "DRIVER_BUSY";
    throw new ApiError(409, code, { departureAt: clash.departure_time.toISOString() });
  }
}

/** The route, bus and driver must belong to the company and be in service. */
async function runnable(
  actor: AccessClaims,
  ids: { routeId: string; busId: string; driverId: string },
  q: Queryable,
) {
  const route = await ownRoute(actor, ids.routeId, q);
  const bus = await ownBus(actor, ids.busId, q);
  const driver = await ownDriver(actor, ids.driverId, q);
  if (!route.is_active) throw new ApiError(409, "INVALID_STATE", { field: "routeId" });
  if (bus.status !== "active") throw new ApiError(409, "INVALID_STATE", { field: "busId" });
  if (driver.status !== "available") throw new ApiError(409, "INVALID_STATE", { field: "driverId" });
  return route;
}

const stopIdsOf = (route: RouteRow) => route.stops.map((s) => s.id);

/** Creates the timetable's trips that don't exist yet; returns how many. */
async function generateFor(timetable: TimetableRow, route: RouteRow, q: Queryable): Promise<number> {
  let created = 0;
  for (const departure of upcomingDepartures(timetable.days_of_week, timetable.departure_time)) {
    const id = await insertTrip(
      {
        routeId: timetable.route_id,
        busId: timetable.bus_id,
        driverId: timetable.driver_id,
        scheduleId: timetable.id,
        departure,
        arrival: arrivalOf(departure, durationOf(route)),
        priceRwf: route.price_rwf,
      },
      q,
    );
    if (id) created += 1;
  }
  return created;
}

// ── Timetables ───────────────────────────────────────────────────────────────

export async function listTimetables(actor: AccessClaims): Promise<TimetableDTO[]> {
  return (await findTimetablesByCompany(companyOf(actor))).map(timetableDTO);
}

export interface TimetableFields {
  routeId: string;
  departureTime: string;
  daysOfWeek: number[];
  busId: string;
  driverId: string;
}

const daysText = (days: number[]) => [...new Set(days)].sort().join("");

export async function createTimetable(
  actor: AccessClaims,
  input: TimetableFields,
  ip: string | null,
): Promise<TimetableDTO> {
  return transaction(async (client) => {
    const route = await runnable(actor, input, client);
    // SRS 4.3: the fare is checked against the RURA cap when a schedule is created.
    await assertWithinCap(
      { originId: route.origin_id, destinationId: route.dest_id, stopIds: stopIdsOf(route) },
      route.price_rwf,
      client,
    );
    const days = daysText(input.daysOfWeek);
    for (const departure of upcomingDepartures(days, input.departureTime)) {
      await assertFree({ ...input, departure, minutes: durationOf(route) }, client);
    }
    const id = await insertTimetable({ ...input, daysOfWeek: days }, client);
    const timetable = (await findTimetableById(id, client)) as TimetableRow;
    const trips = await generateFor(timetable, route, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "timetable.create",
        entityType: "timetable",
        entityId: id,
        newData: { ...input, tripsCreated: trips },
        ip,
      },
      client,
    );
    return timetableDTO(timetable);
  });
}

/**
 * Changes a timetable. Its future trips that nobody booked are replaced by trips that follow the
 * new times, bus and driver; trips with bookings stay as they are.
 */
export async function changeTimetable(
  actor: AccessClaims,
  id: string,
  input: Partial<Omit<TimetableFields, "routeId">> & { active?: boolean },
  ip: string | null,
): Promise<TimetableDTO> {
  return transaction(async (client) => {
    const before = await findTimetableById(id, client);
    if (!before || before.company_id !== companyOf(actor)) throw notFound();
    const next = {
      routeId: before.route_id,
      departureTime: input.departureTime ?? before.departure_time,
      days: input.daysOfWeek ? daysText(input.daysOfWeek) : before.days_of_week,
      busId: input.busId ?? before.bus_id,
      driverId: input.driverId ?? before.driver_id,
      active: input.active ?? before.is_active,
    };

    const removed = await deleteOpenFutureTrips(id, client);
    let route: RouteRow | null = null;
    if (next.active) {
      route = await runnable(actor, next, client);
      await assertWithinCap(
        { originId: route.origin_id, destinationId: route.dest_id, stopIds: stopIdsOf(route) },
        route.price_rwf,
        client,
      );
      for (const departure of upcomingDepartures(next.days, next.departureTime)) {
        await assertFree({ ...next, departure, minutes: durationOf(route), excludeScheduleId: id }, client);
      }
    }
    await updateTimetable(
      id,
      {
        departureTime: input.departureTime,
        daysOfWeek: input.daysOfWeek ? next.days : undefined,
        busId: input.busId,
        driverId: input.driverId,
        active: input.active,
      },
      client,
    );
    const after = (await findTimetableById(id, client)) as TimetableRow;
    const created = route ? await generateFor(after, route, client) : 0;
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "timetable.update",
        entityType: "timetable",
        entityId: id,
        oldData: timetableDTO(before),
        newData: { ...input, tripsRemoved: removed, tripsCreated: created },
        ip,
      },
      client,
    );
    return timetableDTO(after);
  });
}

/**
 * Keeps two weeks of trips ahead for every running timetable (run hourly). A departure whose bus or
 * driver is busy, or whose fare is above the RURA cap, is skipped and logged.
 */
export async function generateUpcomingTrips(q: Queryable = db()): Promise<number> {
  let created = 0;
  const routes = new Map<string, RouteRow | null>();
  // Only departures without a trip cost queries, so an hourly run stays short with many timetables.
  const existing = await findTimetableDepartures(q);
  for (const timetable of await findRunnableTimetables(q)) {
    const has = existing.get(timetable.id);
    const missing = upcomingDepartures(timetable.days_of_week, timetable.departure_time).filter(
      (departure) => !has?.has(departure.getTime()),
    );
    if (missing.length === 0) continue;
    if (!routes.has(timetable.route_id))
      routes.set(timetable.route_id, await findRouteById(timetable.route_id, q));
    const route = routes.get(timetable.route_id);
    if (!route) continue;
    if (route.cap_rwf === null || route.price_rwf > route.cap_rwf) {
      logger.warn("Timetable skipped: route fare above the RURA cap", { timetable: timetable.id });
      continue;
    }
    if (route.est_minutes === null) {
      logger.warn("Timetable skipped: route has no duration", { timetable: timetable.id });
      continue;
    }
    const minutes = route.est_minutes;
    for (const departure of missing) {
      const trip = {
        busId: timetable.bus_id,
        driverId: timetable.driver_id,
        departure,
        minutes,
        excludeScheduleId: timetable.id,
      };
      try {
        await assertFree(trip, q);
      } catch (err) {
        if (err instanceof ApiError) continue;
        throw err;
      }
      const id = await insertTrip(
        {
          routeId: route.id,
          busId: timetable.bus_id,
          driverId: timetable.driver_id,
          scheduleId: timetable.id,
          departure,
          arrival: arrivalOf(departure, minutes),
          priceRwf: route.price_rwf,
        },
        q,
      ).catch((err) => {
        logger.warn("Trip generation failed", { timetable: timetable.id, ...errorFields(err) });
        return null;
      });
      if (id) created += 1;
    }
  }
  return created;
}

/** The hourly job. With several API instances, only the one holding the lock generates. */
export async function runTripGeneration(): Promise<number> {
  return transaction(async (client) => {
    const { rows } = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_xact_lock(hashtext('fika:trip-generation')) as locked",
    );
    return rows[0].locked ? generateUpcomingTrips(client) : 0;
  });
}

// ── Trips ────────────────────────────────────────────────────────────────────

/** Trips of the company (of a branch manager: leaving their branch) over some Kigali days (today and
 * the next 6 by default), with occupancy. */
export async function listTrips(
  actor: AccessClaims,
  options: { date?: string; days: number; routeId?: string },
): Promise<CompanyTripDTO[]> {
  const first = options.date ?? kigaliDate();
  const rows = await findCompanyTrips({
    companyId: companyOf(actor),
    from: kigaliDayRange(first).start,
    to: kigaliDayRange(addDays(first, options.days - 1)).end,
    routeId: options.routeId,
    originId: branchOf(actor) ?? undefined,
  });
  return rows.map(tripDTO);
}

async function ownTrip(actor: AccessClaims, id: string, q?: Queryable): Promise<TripRow> {
  const trip = await findTripById(id, q);
  if (!trip || trip.company_id !== companyOf(actor)) throw notFound();
  const branch = branchOf(actor);
  if (branch && trip.origin_id !== branch) throw notFound();
  return trip;
}

/** An ad-hoc express trip outside the timetables (SRS 4.1). */
export async function createExpressTrip(
  actor: AccessClaims,
  input: { routeId: string; departureAt: Date; busId: string; driverId: string; priceRwf: number | null },
  ip: string | null,
): Promise<CompanyTripDTO> {
  if (input.departureAt.getTime() <= Date.now()) throw badRequest("DEPARTURE_IN_PAST");
  const branch = branchOf(actor);
  // Fares are the agency owner's: a branch manager's trips keep the route's.
  if (branch && input.priceRwf !== null) throw forbidden("BRANCH_FARE_LOCKED");
  return transaction(async (client) => {
    const route = await runnable(actor, input, client);
    if (branch && route.origin_id !== branch) throw forbidden("OUTSIDE_BRANCH");
    const price = input.priceRwf ?? route.price_rwf;
    await assertWithinCap(
      { originId: route.origin_id, destinationId: route.dest_id, stopIds: stopIdsOf(route) },
      price,
      client,
    );
    await assertFree({ ...input, departure: input.departureAt, minutes: durationOf(route) }, client);
    const id = (await insertTrip(
      {
        routeId: route.id,
        busId: input.busId,
        driverId: input.driverId,
        scheduleId: null,
        departure: input.departureAt,
        arrival: arrivalOf(input.departureAt, durationOf(route)),
        priceRwf: price,
      },
      client,
    )) as string;
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "trip.create",
        entityType: "trip",
        entityId: id,
        newData: { ...input, priceRwf: price },
        ip,
      },
      client,
    );
    return tripDTO((await findTripById(id, client)) as TripRow);
  });
}

/** Cancels a trip nobody has booked yet (refunds for booked trips come with the ticketing engine). */
export async function cancelCompanyTrip(
  actor: AccessClaims,
  id: string,
  reason: string,
  ip: string | null,
): Promise<CompanyTripDTO> {
  return transaction(async (client) => {
    const trip = await ownTrip(actor, id, client);
    if (trip.status !== "scheduled") throw new ApiError(409, "INVALID_STATE");
    if ((await countTripBookings(id, client)) > 0) throw new ApiError(409, "TRIP_HAS_BOOKINGS");
    await cancelTrip(id, reason, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "trip.cancel",
        entityType: "trip",
        entityId: id,
        newData: { reason },
        ip,
      },
      client,
    );
    return tripDTO((await findTripById(id, client)) as TripRow);
  });
}

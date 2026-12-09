import { db, type Queryable } from "../db";

/** A trip with its route, bus, driver and live seat counts (an expired hold counts as free). */
export interface TripRow {
  id: string;
  company_id: string;
  route_id: string;
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  departure_time: Date;
  arrival_time: Date | null;
  status: "scheduled" | "boarding" | "departed" | "arrived" | "cancelled";
  price_rwf: number;
  bus_id: string;
  plate_number: string;
  driver_id: string;
  driver_name: string;
  schedule_id: string | null;
  cancel_reason: string | null;
  seats_total: number;
  seats_booked: number;
  seats_held: number;
}

const SELECT_TRIP = `select t.id, r.company_id, t.route_id, r.origin_id, o.name as origin_name, r.dest_id,
  d.name as dest_name, t.departure_time, t.arrival_time, t.status, t.price_rwf, t.bus_id, b.plate_number,
  t.driver_id, dr.full_name as driver_name, t.schedule_id, t.cancel_reason,
  s.total as seats_total, s.booked as seats_booked, s.held as seats_held
  from trips t
  join routes r on r.id = t.route_id
  join locations o on o.id = r.origin_id
  join locations d on d.id = r.dest_id
  join buses b on b.id = t.bus_id
  join drivers dr on dr.id = t.driver_id
  cross join lateral (
    select count(*)::int as total,
      count(*) filter (where ts.status = 'booked')::int as booked,
      count(*) filter (where ts.status = 'held' and ts.held_until > now())::int as held
    from trip_seats ts where ts.trip_id = t.id
  ) s`;

export async function findCompanyTrips(
  options: { companyId: string; from: Date; to: Date; routeId?: string; originId?: string },
  q: Queryable = db(),
): Promise<TripRow[]> {
  const { rows } = await q.query<TripRow>(
    `${SELECT_TRIP}
     where r.company_id = $1 and t.departure_time >= $2 and t.departure_time < $3
       and ($4::uuid is null or t.route_id = $4) and ($5::uuid is null or r.origin_id = $5)
     order by t.departure_time, o.name`,
    [options.companyId, options.from, options.to, options.routeId ?? null, options.originId ?? null],
  );
  return rows;
}

export async function findTripById(id: string, q: Queryable = db()): Promise<TripRow | null> {
  return (await q.query<TripRow>(`${SELECT_TRIP} where t.id = $1`, [id])).rows[0] ?? null;
}

/** A trip as passengers see it: its company, waypoints and live free seats. */
export interface PublicTripRow extends TripRow {
  company_name: string;
  company_logo: string | null;
  est_minutes: number | null;
  stops: { id: string; name: string }[];
}

const SELECT_PUBLIC_TRIP = `select x.*, c.name as company_name, c.logo_url as company_logo, r.est_minutes,
  coalesce((
    select json_agg(json_build_object('id', s.location_id, 'name', l.name) order by s.stop_order)
    from route_stops s join locations l on l.id = s.location_id where s.route_id = x.route_id
  ), '[]'::json) as stops
  from (${SELECT_TRIP}) x
  join routes r on r.id = x.route_id
  join companies c on c.id = x.company_id`;

/** What may be sold: scheduled or boarding, not departed, from an approved company and an active route. */
const ON_SALE = `x.status in ('scheduled', 'boarding') and x.departure_time > now()
  and c.is_approved and not c.is_suspended and r.is_active`;

/** Trips between two stops leaving in [from, to) that are on sale (SRS 4.1 live search). */
export async function findTripsOnSale(
  options: { originId: string; destinationId: string; from: Date; to: Date },
  q: Queryable = db(),
): Promise<PublicTripRow[]> {
  const { rows } = await q.query<PublicTripRow>(
    `${SELECT_PUBLIC_TRIP}
     where x.origin_id = $1 and x.dest_id = $2 and x.departure_time >= $3 and x.departure_time < $4 and ${ON_SALE}
     order by x.departure_time`,
    [options.originId, options.destinationId, options.from, options.to],
  );
  return rows;
}

/** The Kigali days, earliest first, on which trips between two stops are on sale. */
export async function findTripDatesOnSale(
  options: { originId: string; destinationId: string },
  q: Queryable = db(),
): Promise<string[]> {
  const { rows } = await q.query<{ day: string }>(
    `select distinct to_char(x.departure_time at time zone 'Africa/Kigali', 'YYYY-MM-DD') as day
     from (${SELECT_TRIP}) x
     join routes r on r.id = x.route_id
     join companies c on c.id = x.company_id
     where x.origin_id = $1 and x.dest_id = $2 and ${ON_SALE}
     order by 1 limit 92`,
    [options.originId, options.destinationId],
  );
  return rows.map((r) => r.day);
}

export async function findTripOnSale(id: string, q: Queryable = db()): Promise<PublicTripRow | null> {
  const { rows } = await q.query<PublicTripRow>(`${SELECT_PUBLIC_TRIP} where x.id = $1 and ${ON_SALE}`, [id]);
  return rows[0] ?? null;
}

export interface TripInput {
  routeId: string;
  busId: string;
  driverId: string;
  scheduleId: string | null;
  departure: Date;
  arrival: Date;
  priceRwf: number;
}

/**
 * Creates the trip and its seat inventory, one row per seat of the bus in seat-number order.
 * Returns null when the timetable already has a trip at that time.
 */
export async function insertTrip(input: TripInput, q: Queryable = db()): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>(
    `insert into trips (route_id, bus_id, driver_id, schedule_id, departure_time, arrival_time, price_rwf, available_seats)
     select $1, $2, $3, $4, $5, $6, $7, count(*) from bus_seats where bus_id = $2
     on conflict (schedule_id, departure_time) where schedule_id is not null do nothing
     returning id`,
    [
      input.routeId,
      input.busId,
      input.driverId,
      input.scheduleId,
      input.departure,
      input.arrival,
      input.priceRwf,
    ],
  );
  const id = rows[0]?.id;
  if (!id) return null;
  await q.query(
    `insert into trip_seats (trip_id, bus_seat_id, seat_number, position)
     select $1, id, seat_number, row_number() over (order by seat_number) from bus_seats where bus_id = $2`,
    [id, input.busId],
  );
  return id;
}

/**
 * The future departures (epoch ms) each timetable already has a trip for, cancelled ones included,
 * so trip generation only works on the days that are new.
 */
export async function findTimetableDepartures(q: Queryable = db()): Promise<Map<string, Set<number>>> {
  const { rows } = await q.query<{ schedule_id: string; departure_time: Date }>(
    "select schedule_id, departure_time from trips where schedule_id is not null and departure_time > now()",
  );
  const out = new Map<string, Set<number>>();
  for (const row of rows) {
    const set = out.get(row.schedule_id) ?? new Set<number>();
    set.add(row.departure_time.getTime());
    out.set(row.schedule_id, set);
  }
  return out;
}

/**
 * Trips of the bus or the driver that overlap the window, so neither is in two places at once.
 * A trip without an arrival time is taken to last an hour.
 */
export async function findOverlappingTrips(
  options: { busId: string; driverId: string; from: Date; to: Date; excludeScheduleId?: string },
  q: Queryable = db(),
): Promise<{ id: string; bus_id: string; driver_id: string; departure_time: Date }[]> {
  const { rows } = await q.query<{ id: string; bus_id: string; driver_id: string; departure_time: Date }>(
    `select id, bus_id, driver_id, departure_time from trips
     where (bus_id = $1 or driver_id = $2) and status <> 'cancelled'
       and departure_time < $4 and coalesce(arrival_time, departure_time + interval '1 hour') > $3
       and ($5::uuid is null or schedule_id is distinct from $5)
     order by departure_time limit 1`,
    [options.busId, options.driverId, options.from, options.to, options.excludeScheduleId ?? null],
  );
  return rows;
}

/** Removes a timetable's future trips that nobody booked, before regenerating them. */
export async function deleteOpenFutureTrips(scheduleId: string, q: Queryable = db()): Promise<number> {
  const open = `select t.id from trips t where t.schedule_id = $1 and t.status = 'scheduled' and t.departure_time > now()
    and not exists (select 1 from bookings bk where bk.trip_id = t.id)
    and not exists (select 1 from trip_seats ts where ts.trip_id = t.id and ts.status <> 'available')`;
  await q.query(`delete from trip_seats where trip_id in (${open})`, [scheduleId]);
  return (await q.query(`delete from trips where id in (${open})`, [scheduleId])).rowCount ?? 0;
}

/** New fare for the route's trips that haven't left (bookings keep the amount they were made at). */
export async function updateFutureTripPrices(
  routeId: string,
  priceRwf: number,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "update trips set price_rwf = $2 where route_id = $1 and status = 'scheduled' and departure_time > now()",
    [routeId, priceRwf],
  );
}

export async function countTripBookings(tripId: string, q: Queryable = db()): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `select (select count(*) from bookings where trip_id = $1)
       + (select count(*) from trip_seats where trip_id = $1 and status <> 'available') as n`,
    [tripId],
  );
  return Number(rows[0].n);
}

/** Trips whose departure time has passed are departed; past their arrival time, arrived. */
export async function advanceTripStatuses(
  now: Date = new Date(),
  q: Queryable = db(),
): Promise<{ departed: number; arrived: number }> {
  const departed = await q.query(
    "update trips set status = 'departed' where status in ('scheduled', 'boarding') and departure_time <= $1",
    [now],
  );
  const arrived = await q.query(
    "update trips set status = 'arrived' where status = 'departed' and arrival_time <= $1",
    [now],
  );
  return { departed: departed.rowCount ?? 0, arrived: arrived.rowCount ?? 0 };
}

export async function cancelTrip(id: string, reason: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query(
    "update trips set status = 'cancelled', cancel_reason = $2 where id = $1 and status = 'scheduled'",
    [id, reason],
  );
  return rowCount === 1;
}

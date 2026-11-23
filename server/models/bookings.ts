import { db, type Queryable } from "../db";

export type BookingStatus = "pending_payment" | "confirmed" | "expired" | "cancelled";
export type BookingChannel = "web" | "ussd" | "desk" | "agent";

/** A booking with its trip, seats and payment. */
export interface BookingRow {
  id: string;
  booking_reference: string;
  user_id: string;
  trip_id: string;
  status: BookingStatus;
  channel: BookingChannel;
  total_amount_rwf: number;
  seats_count: number;
  hold_expires_at: Date | null;
  confirmed_at: Date | null;
  passenger_name: string | null;
  passenger_phone: string | null;
  language: string;
  agent_id: string | null;
  staff_id: string | null;
  booked_at: Date;
  departure_time: Date;
  arrival_time: Date | null;
  price_rwf: number;
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  plate_number: string;
  company_id: string;
  company_name: string;
  company_logo: string | null;
  payment_id: string | null;
  payment_provider: "mtn" | "airtel" | "cash" | null;
  payment_status: string | null;
  payment_failure: string | null;
  seat_numbers: string[];
}

const SELECT_BOOKING = `select b.id, b.booking_reference, b.user_id, b.trip_id, b.status, b.channel, b.total_amount_rwf,
  b.seats_count, b.hold_expires_at, b.confirmed_at, b.passenger_name, b.passenger_phone, b.language, b.agent_id,
  b.staff_id, b.booked_at, t.departure_time, t.arrival_time, t.price_rwf, r.origin_id, o.name as origin_name,
  r.dest_id, d.name as dest_name, bus.plate_number, c.id as company_id, c.name as company_name,
  c.logo_url as company_logo, p.id as payment_id, p.provider as payment_provider, p.status as payment_status, p.failure_reason as payment_failure,
  coalesce((
    select array_agg(s.seat_number order by s.seat_number)
    from booking_seats x join bus_seats s on s.id = x.bus_seat_id where x.booking_id = b.id
  ), '{}') as seat_numbers
  from bookings b
  join trips t on t.id = b.trip_id
  join routes r on r.id = t.route_id
  join locations o on o.id = r.origin_id
  join locations d on d.id = r.dest_id
  join buses bus on bus.id = t.bus_id
  join companies c on c.id = r.company_id
  left join payments p on p.booking_id = b.id`;

export async function findBookingById(id: string, q: Queryable = db()): Promise<BookingRow | null> {
  return (await q.query<BookingRow>(`${SELECT_BOOKING} where b.id = $1`, [id])).rows[0] ?? null;
}

/** A passenger's bookings, or a field agent's assisted bookings, newest first. */
export async function findBookingsFor(
  who: { userId?: string; agentId?: string },
  limit: number,
  q: Queryable = db(),
): Promise<BookingRow[]> {
  const { rows } = await q.query<BookingRow>(
    `${SELECT_BOOKING} where ($1::uuid is not null and b.user_id = $1) or ($2::uuid is not null and b.agent_id = $2)
     order by b.booked_at desc limit $3`,
    [who.userId ?? null, who.agentId ?? null, limit],
  );
  return rows;
}

export interface NewBooking {
  reference: string;
  userId: string;
  tripId: string;
  seats: number;
  totalRwf: number;
  holdExpiresAt: Date;
  channel: BookingChannel;
  passengerName: string | null;
  passengerPhone: string | null;
  language: string;
  agentId: string | null;
  staffId: string | null;
}

export async function insertBooking(input: NewBooking, q: Queryable = db()): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into bookings (booking_reference, user_id, trip_id, seats_count, total_amount_rwf, hold_expires_at, status,
       channel, passenger_name, passenger_phone, language, agent_id, staff_id)
     values ($1, $2, $3, $4, $5, $6, 'pending_payment', $7, $8, $9, $10, $11, $12)
     returning id`,
    [
      input.reference,
      input.userId,
      input.tripId,
      input.seats,
      input.totalRwf,
      input.holdExpiresAt,
      input.channel,
      input.passengerName,
      input.passengerPhone,
      input.language,
      input.agentId,
      input.staffId,
    ],
  );
  return rows[0].id;
}

/** Locks the booking row for the rest of the transaction. */
export async function lockBooking(
  id: string,
  q: Queryable,
): Promise<{ id: string; status: BookingStatus; hold_expires_at: Date | null; seats_count: number } | null> {
  const { rows } = await q.query<{
    id: string;
    status: BookingStatus;
    hold_expires_at: Date | null;
    seats_count: number;
  }>("select id, status, hold_expires_at, seats_count from bookings where id = $1 for update", [id]);
  return rows[0] ?? null;
}

export async function setBookingStatus(
  id: string,
  status: BookingStatus,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update bookings set status = $2::varchar, updated_at = now(),
       confirmed_at = case when $2::varchar = 'confirmed' then now() else confirmed_at end
     where id = $1`,
    [id, status],
  );
}

/** Holds that ran out without payment, claimed for one instance at a time. */
export async function lockExpiredHolds(limit: number, q: Queryable): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `select id from bookings where status = 'pending_payment' and hold_expires_at <= now()
     order by hold_expires_at limit $1 for update skip locked`,
    [limit],
  );
  return rows.map((r) => r.id);
}

// ── Seats of a trip (SRS 3.3, 4.2) ───────────────────────────────────────────

/**
 * Locks and holds the lowest-numbered free seats of the trip for the booking. A seat is free when
 * available or when its hold ran out. Rows another checkout has locked are skipped rather than
 * waited for, so concurrent checkouts get different seats; fewer than `count` free seats returns [].
 */
export async function holdLowestSeats(
  tripId: string,
  count: number,
  bookingId: string,
  until: Date,
  q: Queryable,
): Promise<{ id: string; bus_seat_id: string; seat_number: string }[]> {
  const { rows } = await q.query<{ id: string; bus_seat_id: string; seat_number: string }>(
    `select id, bus_seat_id, seat_number from trip_seats
     where trip_id = $1 and (status = 'available' or (status = 'held' and held_until <= now()))
     order by position limit $2
     for update skip locked`,
    [tripId, count],
  );
  if (rows.length < count) return [];
  await q.query(
    `update trip_seats set status = 'held', held_until = $2, booking_id = $3, updated_at = now()
     where id = any($1::uuid[])`,
    [rows.map((r) => r.id), until, bookingId],
  );
  return rows;
}

/** The booking's seats, each with its traveller's name (passengerNames[i] for busSeatIds[i]). */
export async function insertBookingSeats(
  bookingId: string,
  busSeatIds: string[],
  passengerNames: (string | null)[],
  q: Queryable,
): Promise<void> {
  await q.query(
    `insert into booking_seats (booking_id, bus_seat_id, passenger_name)
     select $1, seat, name from unnest($2::uuid[], $3::text[]) as s(seat, name)`,
    [bookingId, busSeatIds, busSeatIds.map((_, i) => passengerNames[i] ?? null)],
  );
}

/** How many of the booking's seats are still validly held (locked for the rest of the transaction). */
export async function lockValidHolds(bookingId: string, q: Queryable): Promise<number> {
  const { rows } = await q.query<{ id: string }>(
    "select id from trip_seats where booking_id = $1 and status = 'held' and held_until > now() for update",
    [bookingId],
  );
  return rows.length;
}

/** Turns the booking's still-valid holds into booked seats; returns how many it turned. */
export async function bookHeldSeats(bookingId: string, q: Queryable): Promise<number> {
  const { rowCount } = await q.query(
    `update trip_seats set status = 'booked', held_until = null, updated_at = now()
     where booking_id = $1 and status = 'held' and held_until > now()`,
    [bookingId],
  );
  return rowCount ?? 0;
}

/** Puts the seats the booking still holds back on sale (SRS 4.2, 7.1). */
export async function releaseHeldSeats(bookingId: string, q: Queryable): Promise<number> {
  const { rowCount } = await q.query(
    `update trip_seats set status = 'available', held_until = null, booking_id = null, updated_at = now()
     where booking_id = $1 and status = 'held'`,
    [bookingId],
  );
  return rowCount ?? 0;
}

/** Keeps trips.available_seats in step with the seat inventory. */
export async function refreshAvailableSeats(tripId: string, q: Queryable): Promise<void> {
  await q.query(
    `update trips set available_seats = (
       select count(*) from trip_seats where trip_id = $1 and status <> 'booked'
     ) where id = $1`,
    [tripId],
  );
}

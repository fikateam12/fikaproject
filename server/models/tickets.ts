import { db, type Queryable } from "../db";

export interface TicketRow {
  id: string;
  booking_id: string;
  ticket_code: string;
  validation_code: string;
  qr_code: string;
  seat_number: string;
  passenger_name: string | null;
  is_used: boolean;
  redeemed_at: Date | null;
}

const SELECT_TICKET = `select t.id, t.booking_id, t.ticket_code, t.validation_code, t.qr_code, s.seat_number,
  bs.passenger_name, t.is_used, t.redeemed_at
  from tickets t
  join booking_seats bs on bs.id = t.seat_id
  join bus_seats s on s.id = bs.bus_seat_id`;

export async function findTicketsByBooking(bookingId: string, q: Queryable = db()): Promise<TicketRow[]> {
  const { rows } = await q.query<TicketRow>(
    `${SELECT_TICKET} where t.booking_id = $1 order by s.seat_number`,
    [bookingId],
  );
  return rows;
}

/** The booking's seats that have no ticket yet. */
export async function findUnticketedSeats(bookingId: string, q: Queryable): Promise<{ id: string }[]> {
  const { rows } = await q.query<{ id: string }>(
    `select bs.id from booking_seats bs
     where bs.booking_id = $1 and not exists (select 1 from tickets t where t.seat_id = bs.id)`,
    [bookingId],
  );
  return rows;
}

/** Inserts a ticket unless its code is taken; returns false on a code collision so another can be drawn. */
export async function insertTicket(
  input: {
    id: string;
    bookingId: string;
    seatId: string;
    ticketCode: string;
    validationCode: string;
    qrCode: string;
  },
  q: Queryable,
): Promise<boolean> {
  const { rowCount } = await q.query(
    `insert into tickets (id, booking_id, seat_id, ticket_code, validation_code, qr_code)
     values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
    [input.id, input.bookingId, input.seatId, input.ticketCode, input.validationCode, input.qrCode],
  );
  return rowCount === 1;
}

/** A ticket with what a boarding check needs to know about its booking and trip. */
export interface TicketCheckRow extends TicketRow {
  boarded_at: Date | null;
  fare_rwf: number;
  booking_status: string;
  passenger_phone: string | null;
  company_id: string;
  company_name: string;
  company_logo: string | null;
  origin_name: string;
  dest_name: string;
  departure_time: Date;
  trip_status: string;
  plate_number: string;
}

/** By validation code (89A2B), ticket ID (FK-89A2B) or ticket id (from the QR code). */
export async function findTicketForCheck(
  lookup: { code?: string; id?: string },
  q: Queryable = db(),
): Promise<TicketCheckRow | null> {
  const { rows } = await q.query<TicketCheckRow>(
    `select t.id, t.booking_id, t.ticket_code, t.validation_code, t.qr_code, s.seat_number, bs.passenger_name,
       t.is_used, t.redeemed_at, t.boarded_at, round(b.total_amount_rwf::numeric / b.seats_count)::int as fare_rwf,
       b.status as booking_status, b.passenger_phone, c.id as company_id,
       c.name as company_name, c.logo_url as company_logo, o.name as origin_name, d.name as dest_name, tr.departure_time,
       tr.status as trip_status, bus.plate_number
     from tickets t
     join booking_seats bs on bs.id = t.seat_id
     join bus_seats s on s.id = bs.bus_seat_id
     join bookings b on b.id = t.booking_id
     join trips tr on tr.id = b.trip_id
     join buses bus on bus.id = tr.bus_id
     join routes r on r.id = tr.route_id
     join companies c on c.id = r.company_id
     join locations o on o.id = r.origin_id
     join locations d on d.id = r.dest_id
     where ($1::text is not null and (t.validation_code = upper($1) or t.ticket_code = upper($1)))
        or ($2::uuid is not null and t.id = $2)`,
    [lookup.code ?? null, lookup.id ?? null],
  );
  return rows[0] ?? null;
}

/** A cash sale hands the paper tickets over at once: they are redeemed from the start. */
export async function redeemBookingTickets(bookingId: string, q: Queryable): Promise<void> {
  await q.query(
    "update tickets set is_used = true, redeemed_at = now() where booking_id = $1 and not is_used",
    [bookingId],
  );
}

/** Records the boarding; false when the ticket was already used to board. */
export async function boardTicket(id: string, q: Queryable): Promise<boolean> {
  const { rowCount } = await q.query(
    "update tickets set boarded_at = now() where id = $1 and boarded_at is null",
    [id],
  );
  return rowCount === 1;
}

/** Marks the ticket redeemed; false when it already was (the anti-duplication rule of SRS 4.4). */
export async function redeemTicket(id: string, q: Queryable): Promise<boolean> {
  const { rowCount } = await q.query(
    "update tickets set is_used = true, redeemed_at = now() where id = $1 and not is_used",
    [id],
  );
  return rowCount === 1;
}

export async function insertTicketScan(
  input: {
    ticketId: string;
    result: string;
    staffId: string | null;
    adminId: string | null;
    locationId: string | null;
  },
  q: Queryable,
): Promise<void> {
  await q.query(
    "insert into ticket_scans (ticket_id, result, staff_id, admin_id, location_id) values ($1, $2, $3, $4, $5)",
    [input.ticketId, input.result.slice(0, 20), input.staffId, input.adminId, input.locationId],
  );
}

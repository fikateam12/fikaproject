import { db, type Queryable } from "../db";

/** Sums of paid bookings for one group of a revenue report. */
export interface RevenueGroupRow {
  key: string;
  label: string | null;
  bookings: number;
  seats: number;
  gross_rwf: number;
  fees_rwf: number;
  momo_rwf: number;
  cash_rwf: number;
}

export type RevenueGrouping = "day" | "route" | "channel" | "method" | "company";

/** How each grouping is keyed and labelled (fixed SQL, never user input). */
const GROUPS: Record<RevenueGrouping, { key: string; label: string; order: string }> = {
  day: {
    key: "to_char(b.confirmed_at at time zone 'Africa/Kigali', 'YYYY-MM-DD')",
    label: "null",
    order: "1",
  },
  route: { key: "r.id::text", label: "min(o.name) || ' → ' || min(d.name)", order: "gross_rwf desc" },
  channel: { key: "b.channel", label: "null", order: "gross_rwf desc" },
  method: { key: "coalesce(p.provider, 'none')", label: "null", order: "gross_rwf desc" },
  company: { key: "r.company_id::text", label: "min(c.name)", order: "gross_rwf desc" },
};

/**
 * A company's paid bookings between two instants, grouped (SRS 2.1 "ticket revenue breakdowns"), or
 * every company's with companyId null; with stationId, only trips leaving that bus park. Revenue
 * counts when the booking is paid; FIKA's commission is charged on cash tickets too.
 */
export async function findRevenue(
  companyId: string | null,
  range: { from: Date; to: Date },
  by: RevenueGrouping,
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<RevenueGroupRow[]> {
  const group = GROUPS[by];
  const { rows } = await q.query<RevenueGroupRow>(
    `select ${group.key} as key, ${group.label} as label,
       count(*)::int as bookings, sum(b.seats_count)::int as seats,
       round(sum(b.total_amount_rwf))::bigint as gross_rwf,
       round(coalesce(sum(f.fee_rwf), 0))::bigint as fees_rwf,
       round(coalesce(sum(b.total_amount_rwf) filter (where p.provider in ('mtn', 'airtel')), 0))::bigint as momo_rwf,
       round(coalesce(sum(b.total_amount_rwf) filter (where p.provider = 'cash'), 0))::bigint as cash_rwf
     from bookings b
     join trips t on t.id = b.trip_id
     join routes r on r.id = t.route_id
     join locations o on o.id = r.origin_id
     join locations d on d.id = r.dest_id
     join companies c on c.id = r.company_id
     left join payments p on p.booking_id = b.id
     left join platform_fees f on f.payment_id = p.id
     where ($1::uuid is null or r.company_id = $1) and b.status = 'confirmed'
       and b.confirmed_at >= $2 and b.confirmed_at < $3 and ($4::uuid is null or r.origin_id = $4)
     group by 1
     order by ${group.order}`,
    [companyId, range.from, range.to, stationId],
  );
  return rows;
}

export interface DeskDayRow {
  day: string;
  cash_rwf: number;
  desks: number;
  desks_closed: number;
  counted_rwf: number;
  difference_rwf: number;
}

/** The company's (or one bus park's) desk cash per Kigali day: net cash taken and the end-of-day counts. */
export async function findDeskDays(
  companyId: string,
  range: { first: string; last: string },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<DeskDayRow[]> {
  const { rows } = await q.query<DeskDayRow>(
    `with cash as (
       select business_date, sum(amount_rwf)::bigint as cash_rwf, count(distinct staff_id)::bigint as desks
       from cash_ledger_entries
       where company_id = $1 and business_date between $2::date and $3::date
         and ($4::uuid is null or station_id = $4)
       group by business_date
     ), counts as (
       select business_date, count(*)::bigint as desks_closed, sum(counted_rwf)::bigint as counted_rwf,
         sum(difference_rwf)::bigint as difference_rwf
       from desk_reconciliations
       where company_id = $1 and business_date between $2::date and $3::date
         and ($4::uuid is null or station_id = $4)
       group by business_date
     )
     select to_char(coalesce(cash.business_date, counts.business_date), 'YYYY-MM-DD') as day,
       coalesce(cash.cash_rwf, 0) as cash_rwf, coalesce(cash.desks, 0) as desks,
       coalesce(counts.desks_closed, 0) as desks_closed, coalesce(counts.counted_rwf, 0) as counted_rwf,
       coalesce(counts.difference_rwf, 0) as difference_rwf
     from cash full join counts using (business_date)
     order by 1`,
    [companyId, range.first, range.last, stationId],
  );
  return rows;
}

export interface RevenueBookingRow {
  booking_reference: string;
  booked_at: Date;
  confirmed_at: Date;
  departure_time: Date;
  origin_name: string;
  dest_name: string;
  plate_number: string;
  channel: string;
  provider: string | null;
  seats_count: number;
  total_rwf: number;
  fee_rwf: number;
}

/** Each paid booking, for the export. Passengers' names and numbers are left out (SRS 8.3). */
export async function findRevenueBookings(
  companyId: string,
  range: { from: Date; to: Date },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<RevenueBookingRow[]> {
  const { rows } = await q.query<RevenueBookingRow>(
    `select b.booking_reference, b.booked_at, b.confirmed_at, t.departure_time, o.name as origin_name,
       d.name as dest_name, bs.plate_number, b.channel, p.provider, b.seats_count,
       round(b.total_amount_rwf)::int as total_rwf, round(coalesce(f.fee_rwf, 0))::int as fee_rwf
     from bookings b
     join trips t on t.id = b.trip_id
     join routes r on r.id = t.route_id
     join locations o on o.id = r.origin_id
     join locations d on d.id = r.dest_id
     join buses bs on bs.id = t.bus_id
     left join payments p on p.booking_id = b.id
     left join platform_fees f on f.payment_id = p.id
     where r.company_id = $1 and b.status = 'confirmed' and b.confirmed_at >= $2 and b.confirmed_at < $3
       and ($4::uuid is null or r.origin_id = $4)
     order by b.confirmed_at`,
    [companyId, range.from, range.to, stationId],
  );
  return rows;
}

export interface DriverTripRow {
  id: string;
  departure_time: Date;
  arrival_time: Date | null;
  status: string;
  cancel_reason: string | null;
  origin_name: string;
  dest_name: string;
  plate_number: string;
  seats_total: number;
  seats_booked: number;
  boarded: number;
}

/** The trips a driver of the company drove or is to drive between two instants, newest first. */
export async function findDriverTrips(
  companyId: string,
  driverId: string,
  range: { from: Date; to: Date },
  q: Queryable = db(),
): Promise<DriverTripRow[]> {
  const { rows } = await q.query<DriverTripRow>(
    `select t.id, t.departure_time, t.arrival_time, t.status, t.cancel_reason, o.name as origin_name,
       d.name as dest_name, bs.plate_number,
       (select count(*)::int from trip_seats s where s.trip_id = t.id) as seats_total,
       (select count(*)::int from trip_seats s where s.trip_id = t.id and s.status = 'booked') as seats_booked,
       (select count(*)::int from tickets k join bookings x on x.id = k.booking_id
        where x.trip_id = t.id and k.boarded_at is not null) as boarded
     from trips t
     join routes r on r.id = t.route_id
     join locations o on o.id = r.origin_id
     join locations d on d.id = r.dest_id
     join buses bs on bs.id = t.bus_id
     where t.driver_id = $1 and r.company_id = $2 and t.departure_time >= $3 and t.departure_time < $4
     order by t.departure_time desc`,
    [driverId, companyId, range.from, range.to],
  );
  return rows;
}

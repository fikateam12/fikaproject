import { addDays, kigaliDate } from "../../shared/time";
import { db, type Queryable } from "../db";

// The station desk's cash ledger, end-of-day reconciliations and offline-sale conflicts (SRS 3.5,
// 8.2). Dates are Kigali business days as "YYYY-MM-DD".

export type LedgerEntryType = "ticket_sale" | "parcel_fee" | "refund";

export interface LedgerEntryRow {
  id: string;
  entry_type: LedgerEntryType;
  amount_rwf: number;
  booking_id: string | null;
  booking_reference: string | null;
  parcel_code: string | null;
  passenger_name: string | null;
  seat_numbers: string[] | null;
  conflict_id: string | null;
  offline_client_id: string | null;
  recorded_at: Date;
}

export async function insertLedgerEntry(
  input: {
    companyId: string;
    stationId: string;
    staffId: string;
    businessDate: string;
    type: LedgerEntryType;
    amountRwf: number;
    bookingId?: string | null;
    parcelId?: string | null;
    conflictId?: string | null;
    offlineClientId?: string | null;
    clientHash?: string | null;
    recordedAt: Date;
  },
  q: Queryable,
): Promise<void> {
  await q.query(
    `insert into cash_ledger_entries (company_id, station_id, staff_id, business_date, entry_type, amount_rwf,
       booking_id, conflict_id, offline_client_id, client_hash, recorded_at, parcel_id)
     values ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      input.companyId,
      input.stationId,
      input.staffId,
      input.businessDate,
      input.type,
      input.amountRwf,
      input.bookingId ?? null,
      input.conflictId ?? null,
      input.offlineClientId ?? null,
      input.clientHash ?? null,
      input.recordedAt,
      input.parcelId ?? null,
    ],
  );
}

export async function findLedgerEntries(
  staffId: string,
  date: string,
  q: Queryable = db(),
): Promise<LedgerEntryRow[]> {
  const { rows } = await q.query<LedgerEntryRow>(
    `select e.id, e.entry_type, e.amount_rwf, e.booking_id, b.booking_reference, p.parcel_code,
       coalesce(b.passenger_name, c.passenger_name, p.sender_name) as passenger_name,
       (select array_agg(s.seat_number order by s.seat_number) from booking_seats x
          join bus_seats s on s.id = x.bus_seat_id where x.booking_id = e.booking_id) as seat_numbers,
       e.conflict_id, e.offline_client_id, e.recorded_at
     from cash_ledger_entries e
     left join bookings b on b.id = e.booking_id
     left join desk_sale_conflicts c on c.id = e.conflict_id
     left join parcels p on p.id = e.parcel_id
     where e.staff_id = $1 and e.business_date = $2::date
     order by e.recorded_at, e.created_at`,
    [staffId, date],
  );
  return rows;
}

/** Cash taken and given back by a desk on a day. */
export async function sumLedger(
  staffId: string,
  date: string,
  q: Queryable = db(),
): Promise<{ sales: number; parcels: number; refunds: number; tickets: number }> {
  const { rows } = await q.query<{ sales: number; parcels: number; refunds: number; tickets: number }>(
    `select coalesce(sum(amount_rwf) filter (where entry_type = 'ticket_sale'), 0)::bigint as sales,
       coalesce(sum(amount_rwf) filter (where entry_type = 'parcel_fee'), 0)::bigint as parcels,
       coalesce(-sum(amount_rwf) filter (where entry_type = 'refund'), 0)::bigint as refunds,
       (select count(*)::int from tickets t join cash_ledger_entries x on x.booking_id = t.booking_id
         where x.staff_id = $1 and x.business_date = $2::date) as tickets
     from cash_ledger_entries where staff_id = $1 and business_date = $2::date`,
    [staffId, date],
  );
  return rows[0];
}

export interface ReconciliationRow {
  staff_id: string;
  business_date: string;
  expected_rwf: number;
  counted_rwf: number;
  difference_rwf: number;
  note: string | null;
  closed_at: Date;
}

const RECONCILIATION = `staff_id, business_date::text as business_date, expected_rwf, counted_rwf, difference_rwf, note, closed_at`;

export async function findReconciliation(
  staffId: string,
  date: string,
  q: Queryable = db(),
): Promise<ReconciliationRow | null> {
  const { rows } = await q.query<ReconciliationRow>(
    `select ${RECONCILIATION} from desk_reconciliations where staff_id = $1 and business_date = $2::date`,
    [staffId, date],
  );
  return rows[0] ?? null;
}

/**
 * The business day a desk entry made at `at` counts in: that day, or, when the cashier has already
 * closed it (an offline sale or parcel synced after the count), the first day still open, so a
 * closed count never changes. The entry keeps its own recorded time.
 */
export async function openLedgerDay(staffId: string, at: Date, q: Queryable = db()): Promise<string> {
  let day = kigaliDate(at);
  // Offline entries are at most a week old, so this looks at a handful of days.
  while (await findReconciliation(staffId, day, q)) day = addDays(day, 1);
  return day;
}

export async function insertReconciliation(
  input: {
    companyId: string;
    stationId: string;
    staffId: string;
    date: string;
    expectedRwf: number;
    countedRwf: number;
    note: string | null;
  },
  q: Queryable,
): Promise<void> {
  await q.query(
    `insert into desk_reconciliations (company_id, station_id, staff_id, business_date, expected_rwf, counted_rwf, note)
     values ($1, $2, $3, $4::date, $5, $6, $7)`,
    [
      input.companyId,
      input.stationId,
      input.staffId,
      input.date,
      input.expectedRwf,
      input.countedRwf,
      input.note,
    ],
  );
}

// ── Offline sales that found no seat at sync ────────────────────────────────

export interface ConflictRow {
  id: string;
  company_id: string;
  station_id: string;
  staff_id: string;
  trip_id: string;
  departure_time: Date;
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  seats: number;
  passenger_name: string | null;
  passenger_phone: string;
  amount_rwf: number;
  reason: string;
  recorded_at: Date;
  resolved_at: Date | null;
  resolution: string | null;
}

const SELECT_CONFLICT = `select c.id, c.company_id, c.station_id, c.staff_id, c.trip_id, t.departure_time,
  r.origin_id, o.name as origin_name, r.dest_id, d.name as dest_name, c.seats, c.passenger_name,
  c.passenger_phone, c.amount_rwf, c.reason, c.recorded_at, c.resolved_at, c.resolution
  from desk_sale_conflicts c
  join trips t on t.id = c.trip_id
  join routes r on r.id = t.route_id
  join locations o on o.id = r.origin_id
  join locations d on d.id = r.dest_id`;

export async function insertConflict(
  input: {
    companyId: string;
    stationId: string;
    staffId: string;
    tripId: string;
    seats: number;
    passengerName: string | null;
    passengerPhone: string;
    amountRwf: number;
    offlineClientId: string;
    clientHash: string | null;
    recordedAt: Date;
    reason: string;
  },
  q: Queryable,
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into desk_sale_conflicts (company_id, station_id, staff_id, trip_id, seats, passenger_name, passenger_phone,
       amount_rwf, offline_client_id, client_hash, recorded_at, reason)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [
      input.companyId,
      input.stationId,
      input.staffId,
      input.tripId,
      input.seats,
      input.passengerName,
      input.passengerPhone,
      input.amountRwf,
      input.offlineClientId,
      input.clientHash,
      input.recordedAt,
      input.reason,
    ],
  );
  return rows[0].id;
}

export async function findConflictById(id: string, q: Queryable = db()): Promise<ConflictRow | null> {
  return (await q.query<ConflictRow>(`${SELECT_CONFLICT} where c.id = $1`, [id])).rows[0] ?? null;
}

export async function findConflictByClientId(
  clientId: string,
  q: Queryable = db(),
): Promise<ConflictRow | null> {
  return (
    (await q.query<ConflictRow>(`${SELECT_CONFLICT} where c.offline_client_id = $1`, [clientId])).rows[0] ??
    null
  );
}

export async function findOpenConflicts(staffId: string, q: Queryable = db()): Promise<ConflictRow[]> {
  const { rows } = await q.query<ConflictRow>(
    `${SELECT_CONFLICT} where c.staff_id = $1 and c.resolved_at is null order by c.recorded_at`,
    [staffId],
  );
  return rows;
}

/** Marks the conflict refunded; false when it was already settled. */
export async function resolveConflict(id: string, staffId: string, q: Queryable): Promise<boolean> {
  const { rowCount } = await q.query(
    `update desk_sale_conflicts set resolved_at = now(), resolution = 'refunded', resolved_by = $2
     where id = $1 and resolved_at is null`,
    [id, staffId],
  );
  return rowCount === 1;
}

// ── Cash views for the operator (company) and FIKA (global) ─────────────────

export interface DeskCashRow {
  staff_id: string;
  staff_name: string;
  station_id: string;
  station_name: string;
  sales_rwf: number;
  parcels_rwf: number;
  refunds_rwf: number;
  tickets: number;
  expected_rwf: number | null;
  counted_rwf: number | null;
  difference_rwf: number | null;
  note: string | null;
  closed_at: Date | null;
}

/** Every desk of the company with cash on the day or a reconciliation for it. */
export async function findCompanyDeskCash(
  companyId: string,
  date: string,
  q: Queryable = db(),
): Promise<DeskCashRow[]> {
  const { rows } = await q.query<DeskCashRow>(
    `with desks as (
       select staff_id, station_id from cash_ledger_entries where company_id = $1 and business_date = $2::date
       union select staff_id, station_id from desk_reconciliations where company_id = $1 and business_date = $2::date
     )
     select d.staff_id, s.full_name as staff_name, d.station_id, l.name as station_name,
       coalesce((select sum(amount_rwf) from cash_ledger_entries e where e.staff_id = d.staff_id
         and e.business_date = $2::date and e.entry_type = 'ticket_sale'), 0)::int as sales_rwf,
       coalesce((select sum(amount_rwf) from cash_ledger_entries e where e.staff_id = d.staff_id
         and e.business_date = $2::date and e.entry_type = 'parcel_fee'), 0)::int as parcels_rwf,
       coalesce((select -sum(amount_rwf) from cash_ledger_entries e where e.staff_id = d.staff_id
         and e.business_date = $2::date and e.entry_type = 'refund'), 0)::int as refunds_rwf,
       (select count(*)::int from tickets t join cash_ledger_entries e on e.booking_id = t.booking_id
         where e.staff_id = d.staff_id and e.business_date = $2::date) as tickets,
       r.expected_rwf, r.counted_rwf, r.difference_rwf, r.note, r.closed_at
     from (select distinct staff_id, station_id from desks) d
     join company_staff s on s.id = d.staff_id
     join locations l on l.id = d.station_id
     left join desk_reconciliations r on r.staff_id = d.staff_id and r.business_date = $2::date
     order by l.name, s.full_name`,
    [companyId, date],
  );
  return rows;
}

export interface LedgerExportRow {
  business_date: string;
  station_name: string;
  staff_name: string;
  entry_type: string;
  amount_rwf: number;
  booking_reference: string | null;
  parcel_code: string | null;
  offline: boolean;
  recorded_at: Date;
}

/** All ledger entries of the company between two days, for its financial export. */
export async function findCompanyLedger(
  companyId: string,
  from: string,
  to: string,
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<LedgerExportRow[]> {
  const { rows } = await q.query<LedgerExportRow>(
    `select e.business_date::text as business_date, l.name as station_name, s.full_name as staff_name, e.entry_type,
       e.amount_rwf, b.booking_reference, p.parcel_code, e.offline_client_id is not null as offline, e.recorded_at
     from cash_ledger_entries e
     join locations l on l.id = e.station_id
     join company_staff s on s.id = e.staff_id
     left join bookings b on b.id = e.booking_id
     left join parcels p on p.id = e.parcel_id
     where e.company_id = $1 and e.business_date between $2::date and $3::date
       and ($4::uuid is null or e.station_id = $4)
     order by e.business_date, l.name, s.full_name, e.recorded_at`,
    [companyId, from, to, stationId],
  );
  return rows;
}

export interface CompanyCashRow {
  company_id: string;
  company_name: string;
  sales_rwf: number;
  parcels_rwf: number;
  refunds_rwf: number;
  desks: number;
  desks_closed: number;
  difference_rwf: number;
}

export async function findGlobalCash(date: string, q: Queryable = db()): Promise<CompanyCashRow[]> {
  const { rows } = await q.query<CompanyCashRow>(
    `select c.id as company_id, c.name as company_name,
       coalesce(sum(e.amount_rwf) filter (where e.entry_type = 'ticket_sale'), 0)::bigint as sales_rwf,
       coalesce(sum(e.amount_rwf) filter (where e.entry_type = 'parcel_fee'), 0)::bigint as parcels_rwf,
       coalesce(-sum(e.amount_rwf) filter (where e.entry_type = 'refund'), 0)::bigint as refunds_rwf,
       count(distinct e.staff_id)::int as desks,
       (select count(*)::int from desk_reconciliations r where r.company_id = c.id and r.business_date = $1::date)
         as desks_closed,
       coalesce((select sum(r.difference_rwf) from desk_reconciliations r
         where r.company_id = c.id and r.business_date = $1::date), 0)::int as difference_rwf
     from companies c
     join cash_ledger_entries e on e.company_id = c.id and e.business_date = $1::date
     group by c.id, c.name
     order by c.name`,
    [date],
  );
  return rows;
}

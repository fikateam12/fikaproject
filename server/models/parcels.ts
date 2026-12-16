import { db, type Queryable } from "../db";

// Parcels (SRS 6): intake at the origin desk, custody steps, handover at the destination desk, the
// receipts reissued, the companies' guide prices, and the figures of the three dashboards.

export interface ParcelRow {
  id: string;
  parcel_code: string;
  status: "logged" | "in_transit" | "ready_for_pickup" | "delivered";
  company_id: string;
  company_name: string;
  company_logo: string | null;
  origin_station_id: string;
  origin_name: string;
  destination_station_id: string;
  destination_name: string;
  sender_name: string;
  sender_phone: string;
  receiver_name: string;
  receiver_phone: string;
  description: string;
  fee_rwf: number;
  payment_method: "cash" | "momo";
  pickup_code_encrypted: string;
  pickup_code_salt: string;
  pickup_code_hash: string;
  logged_by: string;
  logged_by_name: string;
  logged_at: Date;
  dispatched_at: Date | null;
  arrived_at: Date | null;
  delivered_at: Date | null;
  delivered_by: string | null;
  delivered_by_name: string | null;
  offline_verified_at: Date | null;
  disputed_at: Date | null;
  dispute_reason: string | null;
  dispute_resolved_at: Date | null;
  dispute_resolution: string | null;
  reprints: number;
  unclaimed: boolean;
}

const SELECT = `select p.id, p.parcel_code, p.status, p.company_id, c.name as company_name, c.logo_url as company_logo,
    p.origin_station_id, o.name as origin_name, p.destination_station_id, d.name as destination_name,
    p.sender_name, p.sender_phone, p.receiver_name, p.receiver_phone, p.description, p.fee_rwf, p.payment_method,
    p.pickup_code_encrypted, p.pickup_code_salt, p.pickup_code_hash,
    p.logged_by, lb.full_name as logged_by_name, p.logged_at, p.dispatched_at, p.arrived_at,
    p.delivered_at, p.delivered_by, dl.full_name as delivered_by_name, p.offline_verified_at,
    p.disputed_at, p.dispute_reason, p.dispute_resolved_at, p.dispute_resolution, p.reprints,
    (p.status = 'ready_for_pickup' and p.arrived_at < now() - interval '72 hours') as unclaimed
  from parcels p
  join companies c on c.id = p.company_id
  join locations o on o.id = p.origin_station_id
  join locations d on d.id = p.destination_station_id
  join company_staff lb on lb.id = p.logged_by
  left join company_staff dl on dl.id = p.delivered_by`;

export interface NewParcel {
  code: string;
  companyId: string;
  originStationId: string;
  destinationStationId: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
  pickupCodeEncrypted: string;
  pickupCodeSalt: string;
  pickupCodeHash: string;
  loggedBy: string;
  loggedAt: Date;
  offlineClientId: string | null;
}

export async function insertParcel(p: NewParcel, q: Queryable): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into parcels (parcel_code, company_id, origin_station_id, destination_station_id, sender_name,
       sender_phone, receiver_name, receiver_phone, description, fee_rwf, payment_method, pickup_code_encrypted,
       pickup_code_salt, pickup_code_hash, logged_by, logged_at, offline_client_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     returning id`,
    [
      p.code,
      p.companyId,
      p.originStationId,
      p.destinationStationId,
      p.senderName,
      p.senderPhone,
      p.receiverName,
      p.receiverPhone,
      p.description,
      p.feeRwf,
      p.paymentMethod,
      p.pickupCodeEncrypted,
      p.pickupCodeSalt,
      p.pickupCodeHash,
      p.loggedBy,
      p.loggedAt,
      p.offlineClientId,
    ],
  );
  return rows[0].id;
}

export async function findParcelById(id: string, q: Queryable = db()): Promise<ParcelRow | null> {
  const { rows } = await q.query<ParcelRow>(`${SELECT} where p.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function findParcelByCode(code: string, q: Queryable = db()): Promise<ParcelRow | null> {
  const { rows } = await q.query<ParcelRow>(`${SELECT} where p.parcel_code = $1`, [code]);
  return rows[0] ?? null;
}

export async function findParcelByClientId(clientId: string, q: Queryable = db()): Promise<ParcelRow | null> {
  const { rows } = await q.query<ParcelRow>(`${SELECT} where p.offline_client_id = $1`, [clientId]);
  return rows[0] ?? null;
}

/** Locks a parcel row for a change of status. */
export async function lockParcel(id: string, q: Queryable): Promise<{ status: ParcelRow["status"] } | null> {
  const { rows } = await q.query<{ status: ParcelRow["status"] }>(
    "select status from parcels where id = $1 for update",
    [id],
  );
  return rows[0] ?? null;
}

/** Parcels for this receiver not handed over yet, at a station or anywhere in a company. */
export async function findParcelsAwaiting(
  where: { stationId?: string; companyId?: string },
  receiverPhone: string,
  q: Queryable = db(),
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where p.receiver_phone = $1 and p.status <> 'delivered'
       and ($2::uuid is null or p.destination_station_id = $2) and ($3::uuid is null or p.company_id = $3)
     order by p.logged_at`,
    [receiverPhone, where.stationId ?? null, where.companyId ?? null],
  );
  return rows;
}

/** Lost-receipt search (6.2.2 A): sender phone, receiver phone or parcel ID. */
export async function searchParcels(
  where: { companyId: string | null; phone: string | null; code: string | null },
  limit = 30,
  q: Queryable = db(),
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where ($1::uuid is null or p.company_id = $1)
       and (($2::text is not null and (p.sender_phone = $2 or p.receiver_phone = $2))
         or ($3::text is not null and p.parcel_code = $3))
     order by p.logged_at desc limit $4`,
    [where.companyId, where.phone, where.code, limit],
  );
  return rows;
}

export async function setParcelStatus(
  id: string,
  change:
    | { status: "in_transit"; by: string; at: Date }
    | { status: "ready_for_pickup"; by: string; at: Date }
    | { status: "delivered"; by: string; at: Date; offlineVerifiedAt: Date | null },
  q: Queryable,
): Promise<void> {
  if (change.status === "in_transit") {
    await q.query(
      "update parcels set status = 'in_transit', dispatched_at = $2, dispatched_by = $3 where id = $1",
      [id, change.at, change.by],
    );
  } else if (change.status === "ready_for_pickup") {
    await q.query(
      `update parcels set status = 'ready_for_pickup', arrived_at = $2, arrived_by = $3,
         dispatched_at = coalesce(dispatched_at, $2) where id = $1`,
      [id, change.at, change.by],
    );
  } else {
    await q.query(
      `update parcels set status = 'delivered', delivered_at = $2, delivered_by = $3, offline_verified_at = $4
       where id = $1`,
      [id, change.at, change.by, change.offlineVerifiedAt],
    );
  }
}

export async function addReprint(id: string, q: Queryable): Promise<void> {
  await q.query("update parcels set reprints = reprints + 1 where id = $1", [id]);
}

export async function setDispute(
  id: string,
  dispute: { reason: string; by: string } | { resolution: string; by: string },
  q: Queryable,
): Promise<void> {
  if ("reason" in dispute) {
    await q.query(
      `update parcels set disputed_at = now(), dispute_reason = $2, disputed_by = $3,
         dispute_resolved_at = null, dispute_resolution = null, dispute_resolved_by = null
       where id = $1`,
      [id, dispute.reason, dispute.by],
    );
  } else {
    await q.query(
      `update parcels set dispute_resolved_at = now(), dispute_resolution = $2, dispute_resolved_by = $3
       where id = $1`,
      [id, dispute.resolution, dispute.by],
    );
  }
}

// ── Custody events ───────────────────────────────────────────────────────────

export type ParcelEvent =
  | "logged"
  | "dispatched"
  | "arrived"
  | "delivered"
  | "reprinted"
  | "resent"
  | "disputed"
  | "resolved";

export async function insertParcelEvent(
  e: {
    parcelId: string;
    event: ParcelEvent;
    actorType: "staff" | "admin";
    actorId: string;
    stationId: string | null;
    at: Date;
    offline?: boolean;
    details?: string | null;
  },
  q: Queryable,
): Promise<void> {
  await q.query(
    `insert into parcel_events (parcel_id, event, actor_type, actor_id, station_id, at, offline, details)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [e.parcelId, e.event, e.actorType, e.actorId, e.stationId, e.at, e.offline ?? false, e.details ?? null],
  );
}

export interface ParcelEventRow {
  event: ParcelEvent;
  at: Date;
  actor_name: string | null;
  station_name: string | null;
  offline: boolean;
  details: string | null;
}

export async function findParcelEvents(parcelId: string, q: Queryable = db()): Promise<ParcelEventRow[]> {
  const { rows } = await q.query<ParcelEventRow>(
    `select e.event, e.at, coalesce(s.full_name, a.full_name) as actor_name, l.name as station_name, e.offline, e.details
     from parcel_events e
     left join company_staff s on e.actor_type = 'staff' and s.id = e.actor_id
     left join admins a on e.actor_type = 'admin' and a.id = e.actor_id
     left join locations l on l.id = e.station_id
     where e.parcel_id = $1 order by e.at, e.created_at`,
    [parcelId],
  );
  return rows;
}

// ── Parcel IDs set aside for offline intake ─────────────────────────────────

export async function findReservedCodes(staffId: string, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query<{ parcel_code: string }>(
    "select parcel_code from parcel_code_reservations where staff_id = $1 and used_at is null order by reserved_at",
    [staffId],
  );
  return rows.map((r) => r.parcel_code);
}

/** Sets a code aside if no parcel or reservation has it yet; false when taken. */
export async function reserveCode(code: string, staffId: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query(
    `insert into parcel_code_reservations (parcel_code, staff_id)
     select $1::varchar, $2::uuid where not exists (select 1 from parcels where parcel_code = $1::varchar)
     on conflict do nothing`,
    [code, staffId],
  );
  return (rowCount ?? 0) > 0;
}

/** Uses up a desk's reserved code; false when it isn't that desk's or was used already. */
export async function claimReservedCode(code: string, staffId: string, q: Queryable): Promise<boolean> {
  const { rowCount } = await q.query(
    `update parcel_code_reservations set used_at = now()
     where parcel_code = $1 and staff_id = $2 and used_at is null`,
    [code, staffId],
  );
  return (rowCount ?? 0) > 0;
}

/** True when a new code collides with a parcel or another desk's reservation. */
export async function codeTaken(code: string, q: Queryable): Promise<boolean> {
  const { rows } = await q.query(
    `select 1 from parcels where parcel_code = $1
     union all select 1 from parcel_code_reservations where parcel_code = $1`,
    [code],
  );
  return rows.length > 0;
}

// ── Guide prices (6.3.2 "Manage Pricing Rates / Size Rules") ────────────────

export interface ParcelRateRow {
  id: string;
  label: string;
  fee_rwf: number;
}

export async function findRates(companyId: string, q: Queryable = db()): Promise<ParcelRateRow[]> {
  const { rows } = await q.query<ParcelRateRow>(
    "select id, label, fee_rwf from parcel_rates where company_id = $1 order by position, label",
    [companyId],
  );
  return rows;
}

export async function replaceRates(
  companyId: string,
  rates: { label: string; feeRwf: number }[],
  q: Queryable,
): Promise<void> {
  await q.query("delete from parcel_rates where company_id = $1", [companyId]);
  for (const [i, r] of rates.entries()) {
    await q.query("insert into parcel_rates (company_id, label, fee_rwf, position) values ($1, $2, $3, $4)", [
      companyId,
      r.label,
      r.feeRwf,
      i,
    ]);
  }
}

// ── Station agent dashboard (6.3.3 A) ───────────────────────────────────────

interface DeskCounts {
  logged: number;
  handed_over: number;
  pending: number;
  shift_cash: number;
  shift_momo: number;
  shift_parcels: number;
}

export async function findDeskCounts(
  stationId: string,
  staffId: string,
  day: { start: Date; end: Date },
  q: Queryable = db(),
): Promise<DeskCounts> {
  const { rows } = await q.query<DeskCounts>(
    `select
       (select count(*)::int from parcels where origin_station_id = $1 and logged_at >= $3 and logged_at < $4) as logged,
       (select count(*)::int from parcels where destination_station_id = $1 and delivered_at >= $3 and delivered_at < $4)
         as handed_over,
       (select count(*)::int from parcels where destination_station_id = $1 and status <> 'delivered') as pending,
       (select coalesce(sum(fee_rwf), 0)::bigint from parcels where logged_by = $2 and payment_method = 'cash'
         and logged_at >= $3 and logged_at < $4) as shift_cash,
       (select coalesce(sum(fee_rwf), 0)::bigint from parcels where logged_by = $2 and payment_method = 'momo'
         and logged_at >= $3 and logged_at < $4) as shift_momo,
       (select count(*)::int from parcels where logged_by = $2 and logged_at >= $3 and logged_at < $4) as shift_parcels`,
    [stationId, staffId, day.start, day.end],
  );
  return rows[0];
}

/** Parcels on their way to or waiting at a station, oldest first. */
export async function findIncoming(
  stationId: string,
  limit = 100,
  q: Queryable = db(),
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where p.destination_station_id = $1 and p.status <> 'delivered' order by p.logged_at limit $2`,
    [stationId, limit],
  );
  return rows;
}

/** Parcels logged at a station and not yet on their way. */
export async function findOutgoing(
  stationId: string,
  limit = 100,
  q: Queryable = db(),
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where p.origin_station_id = $1 and p.status = 'logged' order by p.logged_at limit $2`,
    [stationId, limit],
  );
  return rows;
}

/** Ready for pickup over 72 hours (6.2.2 C), and disputes not resolved, for a company or everyone. */
export async function findExceptions(
  where: { companyId: string | null; stationId?: string | null },
  limit = 200,
  q: Queryable = db(),
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where ($1::uuid is null or p.company_id = $1)
       and ($2::uuid is null or p.destination_station_id = $2)
       and ((p.status = 'ready_for_pickup' and p.arrived_at < now() - interval '72 hours')
         or (p.disputed_at is not null and p.dispute_resolved_at is null))
     order by p.logged_at limit $3`,
    [where.companyId, where.stationId ?? null, limit],
  );
  return rows;
}

/** The branch manifest cached for offline handovers (6.2.3 B). */
export async function findManifest(stationId: string, q: Queryable = db()): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where p.destination_station_id = $1 and p.status <> 'delivered' order by p.logged_at desc limit 1000`,
    [stationId],
  );
  return rows;
}

// ── Reports (6.3.3 B, C) ────────────────────────────────────────────────────

export interface MoneyRow {
  parcels: number;
  gross_rwf: number;
  cash_rwf: number;
  momo_rwf: number;
}

const MONEY = `count(*)::bigint as parcels, coalesce(sum(p.fee_rwf), 0)::bigint as gross_rwf,
  coalesce(sum(p.fee_rwf) filter (where p.payment_method = 'cash'), 0)::bigint as cash_rwf,
  coalesce(sum(p.fee_rwf) filter (where p.payment_method = 'momo'), 0)::bigint as momo_rwf`;

/** Parcels logged between two instants (at one branch, with stationId), by Kigali day, week or month. */
export async function findSeries(
  companyId: string | null,
  range: { start: Date; end: Date },
  period: "day" | "week" | "month",
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<(MoneyRow & { period: string })[]> {
  const { rows } = await q.query<MoneyRow & { period: string }>(
    `select to_char(date_trunc($4, p.logged_at at time zone 'Africa/Kigali'), 'YYYY-MM-DD') as period, ${MONEY}
     from parcels p where ($1::uuid is null or p.company_id = $1) and p.logged_at >= $2 and p.logged_at < $3
       and ($5::uuid is null or p.origin_station_id = $5)
     group by 1 order by 1`,
    [companyId, range.start, range.end, period, stationId],
  );
  return rows;
}

/** Parcels logged (at one branch, with stationId) and delivered there, between two instants. */
export async function findTotals(
  companyId: string | null,
  range: { start: Date; end: Date },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<MoneyRow & { delivered: number }> {
  const { rows } = await q.query<MoneyRow & { delivered: number }>(
    `select ${MONEY},
       (select count(*)::int from parcels x where ($1::uuid is null or x.company_id = $1)
          and x.delivered_at >= $2 and x.delivered_at < $3
          and ($4::uuid is null or x.destination_station_id = $4)) as delivered
     from parcels p where ($1::uuid is null or p.company_id = $1) and p.logged_at >= $2 and p.logged_at < $3
       and ($4::uuid is null or p.origin_station_id = $4)`,
    [companyId, range.start, range.end, stationId],
  );
  return rows[0];
}

type BranchRow = MoneyRow & { station_id: string; station_name: string; received: number; delivered: number };

/** Per branch: what it took in (as origin), received and handed over (as destination). */
export async function findBranches(
  companyId: string,
  range: { start: Date; end: Date },
  q: Queryable = db(),
): Promise<BranchRow[]> {
  const { rows } = await q.query<BranchRow>(
    `with stations as (
       select origin_station_id as id from parcels where company_id = $1 and logged_at >= $2 and logged_at < $3
       union select destination_station_id from parcels where company_id = $1
         and ((logged_at >= $2 and logged_at < $3) or (delivered_at >= $2 and delivered_at < $3))
     )
     select s.id as station_id, l.name as station_name,
       (select count(*)::int from parcels p where p.company_id = $1 and p.origin_station_id = s.id
          and p.logged_at >= $2 and p.logged_at < $3) as parcels,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.company_id = $1 and p.origin_station_id = s.id
          and p.logged_at >= $2 and p.logged_at < $3) as gross_rwf,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.company_id = $1 and p.origin_station_id = s.id
          and p.payment_method = 'cash' and p.logged_at >= $2 and p.logged_at < $3) as cash_rwf,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.company_id = $1 and p.origin_station_id = s.id
          and p.payment_method = 'momo' and p.logged_at >= $2 and p.logged_at < $3) as momo_rwf,
       (select count(*)::int from parcels p where p.company_id = $1 and p.destination_station_id = s.id
          and p.logged_at >= $2 and p.logged_at < $3) as received,
       (select count(*)::int from parcels p where p.company_id = $1 and p.destination_station_id = s.id
          and p.delivered_at >= $2 and p.delivered_at < $3) as delivered
     from stations s join locations l on l.id = s.id
     order by gross_rwf desc, l.name`,
    [companyId, range.start, range.end],
  );
  return rows;
}

type AgentRow = MoneyRow & { staff_id: string; staff_name: string; handovers: number; reprints: number };

/** Agent accountability (6.3.3 B): what each agent logged and collected, handed over and reissued. */
export async function findAgents(
  companyId: string,
  range: { start: Date; end: Date },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<AgentRow[]> {
  const { rows } = await q.query<AgentRow>(
    `with agents as (
       select logged_by as id from parcels where company_id = $1 and logged_at >= $2 and logged_at < $3
       union select delivered_by from parcels where company_id = $1 and delivered_at >= $2 and delivered_at < $3
       union select e.actor_id from parcel_events e join parcels p on p.id = e.parcel_id
         where p.company_id = $1 and e.actor_type = 'staff' and e.event in ('reprinted', 'resent')
           and e.at >= $2 and e.at < $3
     )
     select a.id as staff_id, s.full_name as staff_name,
       (select count(*)::int from parcels p where p.logged_by = a.id and p.logged_at >= $2 and p.logged_at < $3)
         as parcels,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.logged_by = a.id
          and p.logged_at >= $2 and p.logged_at < $3) as gross_rwf,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.logged_by = a.id and p.payment_method = 'cash'
          and p.logged_at >= $2 and p.logged_at < $3) as cash_rwf,
       (select coalesce(sum(p.fee_rwf), 0)::bigint from parcels p where p.logged_by = a.id and p.payment_method = 'momo'
          and p.logged_at >= $2 and p.logged_at < $3) as momo_rwf,
       (select count(*)::int from parcels p where p.delivered_by = a.id and p.delivered_at >= $2
          and p.delivered_at < $3) as handovers,
       (select count(*)::int from parcel_events e where e.actor_id = a.id and e.event in ('reprinted', 'resent')
          and e.at >= $2 and e.at < $3) as reprints
     from agents a join company_staff s on s.id = a.id
     where ($4::uuid is null or s.station_id = $4)
     order by gross_rwf desc, s.full_name`,
    [companyId, range.start, range.end, stationId],
  );
  return rows;
}

interface ReissueRow {
  at: Date;
  parcel_code: string;
  actor_name: string | null;
  event: "reprinted" | "resent";
  station_name: string | null;
}

/** Every receipt reissued (reprint or resend) in a company: the anti-fraud trail (6.2.2 A). */
export async function findReissues(
  companyId: string,
  range: { start: Date; end: Date },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<ReissueRow[]> {
  const { rows } = await q.query<ReissueRow>(
    `select e.at, p.parcel_code, coalesce(s.full_name, a.full_name) as actor_name, e.event, l.name as station_name
     from parcel_events e join parcels p on p.id = e.parcel_id
     left join company_staff s on e.actor_type = 'staff' and s.id = e.actor_id
     left join admins a on e.actor_type = 'admin' and a.id = e.actor_id
     left join locations l on l.id = e.station_id
     where p.company_id = $1 and e.event in ('reprinted', 'resent') and e.at >= $2 and e.at < $3
       and ($4::uuid is null or e.station_id = $4)
     order by e.at desc limit 200`,
    [companyId, range.start, range.end, stationId],
  );
  return rows;
}

type AgencyRow = MoneyRow & {
  company_id: string;
  company_name: string;
  delivered: number;
  unclaimed: number;
  disputed: number;
};

/** Per agency, for FIKA (6.3.3 C). */
export async function findAgencies(
  range: { start: Date; end: Date },
  q: Queryable = db(),
): Promise<AgencyRow[]> {
  const { rows } = await q.query<AgencyRow>(
    `select c.id as company_id, c.name as company_name,
       count(p.id) filter (where p.logged_at >= $1 and p.logged_at < $2)::int as parcels,
       coalesce(sum(p.fee_rwf) filter (where p.logged_at >= $1 and p.logged_at < $2), 0)::bigint as gross_rwf,
       coalesce(sum(p.fee_rwf) filter (where p.payment_method = 'cash' and p.logged_at >= $1 and p.logged_at < $2), 0)::bigint
         as cash_rwf,
       coalesce(sum(p.fee_rwf) filter (where p.payment_method = 'momo' and p.logged_at >= $1 and p.logged_at < $2), 0)::bigint
         as momo_rwf,
       count(p.id) filter (where p.delivered_at >= $1 and p.delivered_at < $2)::int as delivered,
       count(p.id) filter (where p.status = 'ready_for_pickup' and p.arrived_at < now() - interval '72 hours')::int
         as unclaimed,
       count(p.id) filter (where p.disputed_at is not null and p.dispute_resolved_at is null)::int as disputed
     from companies c join parcels p on p.company_id = c.id
     group by c.id, c.name
     having count(p.id) filter (where p.logged_at >= $1 and p.logged_at < $2) > 0
        or count(p.id) filter (where p.status <> 'delivered') > 0
     order by gross_rwf desc, c.name`,
    [range.start, range.end],
  );
  return rows;
}

/** Parcels logged between two instants (sent from or to one branch, with stationId), for the CSV exports. */
export async function findParcelsLogged(
  companyId: string | null,
  range: { start: Date; end: Date },
  q: Queryable = db(),
  stationId: string | null = null,
): Promise<ParcelRow[]> {
  const { rows } = await q.query<ParcelRow>(
    `${SELECT} where ($1::uuid is null or p.company_id = $1) and p.logged_at >= $2 and p.logged_at < $3
       and ($4::uuid is null or p.origin_station_id = $4 or p.destination_station_id = $4)
     order by p.logged_at`,
    [companyId, range.start, range.end, stationId],
  );
  return rows;
}

// ── Offline sync batches (6.2.3 B) ──────────────────────────────────────────

export async function insertSyncBatch(
  b: {
    staffId: string;
    companyId: string;
    stationId: string | null;
    parcels: number;
    handovers: number;
    conflicts: number;
    rejected: number;
  },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `insert into parcel_sync_batches (staff_id, company_id, station_id, parcels, handovers, conflicts, rejected)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [b.staffId, b.companyId, b.stationId, b.parcels, b.handovers, b.conflicts, b.rejected],
  );
}

interface SyncTotals {
  batches: number;
  parcels: number;
  handovers: number;
  conflicts: number;
  rejected: number;
}

interface SyncBatchRow {
  received_at: Date;
  staff_name: string;
  company_name: string;
  parcels: number;
  handovers: number;
  conflicts: number;
  rejected: number;
}

export async function findSyncHealth(
  range: { start: Date; end: Date },
  q: Queryable = db(),
): Promise<{ totals: SyncTotals; recent: SyncBatchRow[] }> {
  const [totals, recent] = await Promise.all([
    q.query<SyncTotals>(
      `select count(*)::int as batches, coalesce(sum(parcels), 0)::int as parcels,
         coalesce(sum(handovers), 0)::int as handovers, coalesce(sum(conflicts), 0)::int as conflicts,
         coalesce(sum(rejected), 0)::int as rejected
       from parcel_sync_batches where received_at >= $1 and received_at < $2`,
      [range.start, range.end],
    ),
    q.query<SyncBatchRow>(
      `select b.received_at, s.full_name as staff_name, c.name as company_name, b.parcels, b.handovers,
         b.conflicts, b.rejected
       from parcel_sync_batches b join company_staff s on s.id = b.staff_id join companies c on c.id = b.company_id
       where b.received_at >= $1 and b.received_at < $2 order by b.received_at desc limit 20`,
      [range.start, range.end],
    ),
  ]);
  return { totals: totals.rows[0], recent: recent.rows };
}

/** Whether the location is an active place parcels can be sent to or from. */
export async function stationExists(id: string, q: Queryable = db()): Promise<{ name: string } | null> {
  const { rows } = await q.query<{ name: string }>("select name from locations where id = $1 and is_active", [
    id,
  ]);
  return rows[0] ?? null;
}

import { db, type Queryable } from "../db";

/** An agent's results over a period: assisted bookings, passengers registered, hours at work. */
export interface AgentPerformanceRow {
  agent_id: string;
  agent_code: string;
  full_name: string;
  is_active: boolean;
  home_station_id: string | null;
  home_station_name: string | null;
  bookings: number;
  seats: number;
  value_rwf: number;
  registrations: number;
  /** Passengers registered in the period who have paid for a trip since. */
  conversions: number;
  active_hours: number;
}

export async function findAgentPerformance(
  options: { from: Date; to: Date; agentId?: string },
  q: Queryable = db(),
): Promise<AgentPerformanceRow[]> {
  const { rows } = await q.query<AgentPerformanceRow>(
    `with b as (
       select agent_id, count(*)::int as bookings, sum(seats_count)::int as seats,
         sum(total_amount_rwf)::bigint as value_rwf
       from bookings
       where agent_id is not null and status = 'confirmed' and booked_at >= $1 and booked_at < $2
       group by agent_id
     ), r as (
       select u.registered_by_agent_id as agent_id, count(*)::int as registrations,
         count(*) filter (where exists (
           select 1 from bookings x where x.user_id = u.id and x.status = 'confirmed'
         ))::int as conversions
       from users u
       where u.registered_by_agent_id is not null and u.created_at >= $1 and u.created_at < $2
       group by u.registered_by_agent_id
     ), h as (
       select agent_id, count(*)::int as active_hours
       from agent_activity_hours where hour >= $1 and hour < $2 group by agent_id
     )
     select a.id as agent_id, a.agent_code, a.full_name, a.is_active, a.home_station_id,
       l.name as home_station_name,
       coalesce(b.bookings, 0) as bookings, coalesce(b.seats, 0) as seats, coalesce(b.value_rwf, 0) as value_rwf,
       coalesce(r.registrations, 0) as registrations, coalesce(r.conversions, 0) as conversions,
       coalesce(h.active_hours, 0) as active_hours
     from field_agents a
     left join locations l on l.id = a.home_station_id
     left join b on b.agent_id = a.id
     left join r on r.agent_id = a.id
     left join h on h.agent_id = a.id
     where $3::uuid is null or a.id = $3
     order by coalesce(b.bookings, 0) desc, coalesce(r.conversions, 0) desc, coalesce(r.registrations, 0) desc,
       a.agent_code`,
    [options.from, options.to, options.agentId ?? null],
  );
  return rows;
}

export interface AgentDayRow {
  day: string;
  bookings: number;
  registrations: number;
  active_hours: number;
}

/** One agent's results per Kigali day, from day `first` to day `last` (YYYY-MM-DD). */
export async function findAgentDays(
  agentId: string,
  range: { first: string; last: string; from: Date; to: Date },
  q: Queryable = db(),
): Promise<AgentDayRow[]> {
  const { rows } = await q.query<AgentDayRow>(
    `with days as (
       select generate_series($2::date, $3::date, interval '1 day')::date as day
     ), b as (
       select (booked_at at time zone 'Africa/Kigali')::date as day, count(*)::int as n
       from bookings
       where agent_id = $1 and status = 'confirmed' and booked_at >= $4 and booked_at < $5
       group by 1
     ), r as (
       select (created_at at time zone 'Africa/Kigali')::date as day, count(*)::int as n
       from users where registered_by_agent_id = $1 and created_at >= $4 and created_at < $5
       group by 1
     ), h as (
       select (hour at time zone 'Africa/Kigali')::date as day, count(*)::int as n
       from agent_activity_hours where agent_id = $1 and hour >= $4 and hour < $5
       group by 1
     )
     select to_char(days.day, 'YYYY-MM-DD') as day, coalesce(b.n, 0) as bookings,
       coalesce(r.n, 0) as registrations, coalesce(h.n, 0) as active_hours
     from days left join b using (day) left join r using (day) left join h using (day)
     order by days.day`,
    [agentId, range.first, range.last, range.from, range.to],
  );
  return rows;
}

/** Notes that the agent worked in this clock hour. */
export async function insertAgentHour(agentId: string, hour: Date, q: Queryable = db()): Promise<void> {
  await q.query("insert into agent_activity_hours (agent_id, hour) values ($1, $2) on conflict do nothing", [
    agentId,
    hour,
  ]);
}

export interface IncentiveTierRow {
  min_bookings: number;
  per_booking_rwf: number;
  per_conversion_rwf: number;
}

export async function findIncentiveTiers(q: Queryable = db()): Promise<IncentiveTierRow[]> {
  const { rows } = await q.query<IncentiveTierRow>(
    "select min_bookings, per_booking_rwf, per_conversion_rwf from agent_incentive_tiers order by min_bookings",
  );
  return rows;
}

export async function replaceIncentiveTiers(
  tiers: { minBookings: number; perBookingRwf: number; perConversionRwf: number }[],
  q: Queryable = db(),
): Promise<void> {
  await q.query("delete from agent_incentive_tiers");
  for (const tier of tiers) {
    await q.query(
      "insert into agent_incentive_tiers (min_bookings, per_booking_rwf, per_conversion_rwf) values ($1, $2, $3)",
      [tier.minBookings, tier.perBookingRwf, tier.perConversionRwf],
    );
  }
}

export interface AgentPassengerRow {
  id: string;
  full_name: string | null;
  phone_number: string;
  created_at: Date;
  bookings: number;
}

/** Passengers an agent registered, newest first, with how many trips each has paid for. */
export async function findAgentPassengers(
  agentId: string,
  options: { limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: AgentPassengerRow[]; total: number }> {
  const { rows } = await q.query<AgentPassengerRow & { total: number }>(
    `select u.id, u.full_name, u.phone_number, u.created_at,
       (select count(*)::int from bookings b where b.user_id = u.id and b.status = 'confirmed') as bookings,
       count(*) over ()::int as total
     from users u where u.registered_by_agent_id = $1
     order by u.created_at desc limit $2 offset $3`,
    [agentId, options.limit, options.offset],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

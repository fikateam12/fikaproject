import { db, type Queryable } from "../db";

export interface RouteRow {
  id: string;
  company_id: string;
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  price_rwf: number;
  est_minutes: number | null;
  distance_km: number | null;
  is_active: boolean;
  created_at: Date;
  stops: { id: string; name: string; minutes: number | null }[];
  timetables: number;
  /** The RURA cap that applies (see models/fare-caps), null when there is none. */
  cap_rwf: number | null;
}

const SELECT_ROUTE = `select r.id, r.company_id, r.origin_id, o.name as origin_name, r.dest_id, d.name as dest_name,
  r.price_rwf, r.est_minutes, r.distance_km, r.is_active, r.created_at,
  coalesce((
    select json_agg(json_build_object('id', s.location_id, 'name', l.name, 'minutes', s.est_minutes_from_origin)
      order by s.stop_order)
    from route_stops s join locations l on l.id = s.location_id where s.route_id = r.id
  ), '[]'::json) as stops,
  (select count(*)::int from route_schedules rs where rs.route_id = r.id and rs.is_active) as timetables,
  (select f.base_price_rwf from location_fares f
    where least(f.origin_id, f.destination_id) = least(r.origin_id, r.dest_id)
      and greatest(f.origin_id, f.destination_id) = greatest(r.origin_id, r.dest_id)
      and (f.via_id is null or exists (
        select 1 from route_stops s where s.route_id = r.id and s.location_id = f.via_id))
    order by f.via_id is null, f.base_price_rwf limit 1) as cap_rwf
  from routes r
  join locations o on o.id = r.origin_id
  join locations d on d.id = r.dest_id`;

export async function findRoutesByCompany(companyId: string, q: Queryable = db()): Promise<RouteRow[]> {
  const { rows } = await q.query<RouteRow>(
    `${SELECT_ROUTE} where r.company_id = $1 order by not r.is_active, o.name, d.name`,
    [companyId],
  );
  return rows;
}

export async function findRouteById(id: string, q: Queryable = db()): Promise<RouteRow | null> {
  return (await q.query<RouteRow>(`${SELECT_ROUTE} where r.id = $1`, [id])).rows[0] ?? null;
}

export interface PopularRouteRow {
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  min_price: number;
  min_minutes: number | null;
  companies: number;
}

/** Origin–destination pairs served by approved companies, the busiest first, with the lowest fare. */
export async function findPopularRoutes(limit: number, q: Queryable = db()): Promise<PopularRouteRow[]> {
  const { rows } = await q.query<PopularRouteRow>(
    `select r.origin_id, o.name as origin_name, r.dest_id, d.name as dest_name,
       min(r.price_rwf) as min_price, min(r.est_minutes) as min_minutes, count(distinct r.company_id)::int as companies
     from routes r
     join companies c on c.id = r.company_id and c.is_approved and not c.is_suspended
     join locations o on o.id = r.origin_id
     join locations d on d.id = r.dest_id
     where r.is_active
     group by r.origin_id, o.name, r.dest_id, d.name
     order by companies desc, (
       select count(*) from trips t join routes x on x.id = t.route_id
       where x.origin_id = r.origin_id and x.dest_id = r.dest_id and t.departure_time > now()
     ) desc, o.name
     limit $1`,
    [limit],
  );
  return rows;
}

export interface RouteInput {
  companyId: string;
  originId: string;
  destinationId: string;
  priceRwf: number;
  estMinutes: number | null;
  distanceKm: number | null;
}

export async function insertRoute(input: RouteInput, q: Queryable = db()): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into routes (company_id, origin_id, dest_id, price_rwf, est_minutes, distance_km)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [
      input.companyId,
      input.originId,
      input.destinationId,
      input.priceRwf,
      input.estMinutes,
      input.distanceKm,
    ],
  );
  return rows[0].id;
}

/** Intermediate stops (waypoints) in travel order. */
export async function replaceRouteStops(
  routeId: string,
  stops: { locationId: string; minutesFromOrigin: number | null }[],
  q: Queryable = db(),
): Promise<void> {
  await q.query("delete from route_stops where route_id = $1", [routeId]);
  if (stops.length === 0) return;
  await q.query(
    `insert into route_stops (route_id, location_id, stop_order, est_minutes_from_origin)
     select $1, s.location_id, s.stop_order, s.minutes
     from unnest($2::uuid[], $3::int[], $4::int[]) as s(location_id, stop_order, minutes)`,
    [
      routeId,
      stops.map((s) => s.locationId),
      stops.map((_, i) => i + 1),
      stops.map((s) => s.minutesFromOrigin),
    ],
  );
}

export async function updateRoute(
  id: string,
  input: { priceRwf?: number; estMinutes?: number | null; distanceKm?: number | null; active?: boolean },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update routes set
       price_rwf = coalesce($2, price_rwf),
       est_minutes = case when $7 then $3 else est_minutes end,
       distance_km = case when $4 then $5 else distance_km end,
       is_active = coalesce($6, is_active),
       updated_at = now()
     where id = $1`,
    [
      id,
      input.priceRwf ?? null,
      input.estMinutes ?? null,
      input.distanceKm !== undefined,
      input.distanceKm ?? null,
      input.active ?? null,
      input.estMinutes !== undefined,
    ],
  );
}

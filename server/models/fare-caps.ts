import { db, type Queryable } from "../db";

// RURA fare caps (location_fares, SRS 4.3). A cap covers both directions between two stops. Some
// pairs have a cap per road, identified by a town the road passes through (via): a route that stops
// in that town gets that cap, any other route between the stops gets the direct one (via null).

export interface CapRow {
  id: string;
  origin_id: string;
  origin_name: string;
  destination_id: string;
  destination_name: string;
  via_id: string | null;
  via_name: string | null;
  base_price_rwf: number;
  distance_km: number | null;
  source: "rura" | "admin" | "test";
  updated_at: Date;
}

export interface CapListRow extends CapRow {
  routes: number;
  routes_above: number;
}

const SELECT_CAP = `select f.id, f.origin_id, o.name as origin_name, f.destination_id, d.name as destination_name,
  f.via_id, v.name as via_name, f.base_price_rwf, f.distance_km, f.source, f.updated_at
  from location_fares f
  join locations o on o.id = f.origin_id
  join locations d on d.id = f.destination_id
  left join locations v on v.id = f.via_id`;

/** Same unordered pair of stops. */
const SAME_PAIR = (a: string, b: string, x: string, y: string) =>
  `least(${a}, ${b}) = least(${x}, ${y}) and greatest(${a}, ${b}) = greatest(${x}, ${y})`;

/**
 * The cap that applies between two stops for a route through the given stops: the cap of a road
 * the route takes if there is one (the lowest, if several), otherwise the direct cap.
 */
export async function findApplicableCap(
  originId: string,
  destinationId: string,
  stopIds: string[],
  q: Queryable = db(),
): Promise<CapRow | null> {
  const { rows } = await q.query<CapRow>(
    `${SELECT_CAP}
     where ${SAME_PAIR("f.origin_id", "f.destination_id", "$1::uuid", "$2::uuid")}
       and (f.via_id is null or f.via_id = any($3::uuid[]))
     order by f.via_id is null, f.base_price_rwf
     limit 1`,
    [originId, destinationId, stopIds],
  );
  return rows[0] ?? null;
}

/** Active routes with the id of the cap that applies to each (null when there is none). */
const ROUTE_CAPS = `route_caps as (
  select r.id as route_id, r.price_rwf, (
    select f.id from location_fares f
    where ${SAME_PAIR("f.origin_id", "f.destination_id", "r.origin_id", "r.dest_id")}
      and (f.via_id is null or exists (
        select 1 from route_stops s where s.route_id = r.id and s.location_id = f.via_id))
    order by f.via_id is null, f.base_price_rwf
    limit 1
  ) as cap_id
  from routes r where r.is_active
)`;

export async function findCaps(
  options: { search?: string; stopId?: string; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: CapListRow[]; total: number }> {
  const where = `($1::text is null or o.name ilike '%' || $1 || '%' or d.name ilike '%' || $1 || '%')
    and ($2::uuid is null or f.origin_id = $2 or f.destination_id = $2)`;
  const params = [options.search?.trim() || null, options.stopId ?? null];
  const { rows } = await q.query<CapListRow>(
    `with ${ROUTE_CAPS}
     select c.*,
       (select count(*)::int from route_caps rc where rc.cap_id = c.id) as routes,
       (select count(*)::int from route_caps rc where rc.cap_id = c.id and rc.price_rwf > c.base_price_rwf) as routes_above
     from (${SELECT_CAP} where ${where}) c
     order by c.origin_name, c.destination_name, c.via_name nulls first
     limit $3 offset $4`,
    [...params, options.limit, options.offset],
  );
  const count = await q.query<{ n: number }>(
    `select count(*)::int as n from location_fares f
     join locations o on o.id = f.origin_id join locations d on d.id = f.destination_id where ${where}`,
    params,
  );
  return { rows, total: count.rows[0].n };
}

export async function findCapById(id: string, q: Queryable = db()): Promise<CapRow | null> {
  return (await q.query<CapRow>(`${SELECT_CAP} where f.id = $1`, [id])).rows[0] ?? null;
}

/** The cap for exactly this pair (either direction) and road. */
export async function findCapForPair(
  originId: string,
  destinationId: string,
  viaId: string | null,
  q: Queryable = db(),
): Promise<CapRow | null> {
  const { rows } = await q.query<CapRow>(
    `${SELECT_CAP} where ${SAME_PAIR("f.origin_id", "f.destination_id", "$1::uuid", "$2::uuid")}
       and f.via_id is not distinct from $3::uuid`,
    [originId, destinationId, viaId],
  );
  return rows[0] ?? null;
}

export async function insertCap(
  input: {
    originId: string;
    destinationId: string;
    viaId: string | null;
    capRwf: number;
    distanceKm: number | null;
    source: "admin" | "test";
    adminId: string | null;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into location_fares (origin_id, destination_id, via_id, base_price_rwf, distance_km, source, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [
      input.originId,
      input.destinationId,
      input.viaId,
      input.capRwf,
      input.distanceKm,
      input.source,
      input.adminId,
    ],
  );
  return rows[0].id;
}

/** A FIKA admin sets a new ceiling (an override of the registry value, SRS 2.1). */
export async function updateCapAmount(
  id: string,
  capRwf: number,
  adminId: string,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "update location_fares set base_price_rwf = $2, source = 'admin', updated_by = $3, updated_at = now() where id = $1",
    [id, capRwf, adminId],
  );
}

/** Active routes the cap applies to, and how many of them are priced above it. */
export async function countCapRoutes(
  capId: string,
  q: Queryable = db(),
): Promise<{ routes: number; routesAbove: number }> {
  const { rows } = await q.query<{ routes: number; above: number }>(
    `with ${ROUTE_CAPS}
     select count(*)::int as routes, count(*) filter (where rc.price_rwf > f.base_price_rwf)::int as above
     from route_caps rc join location_fares f on f.id = rc.cap_id
     where rc.cap_id = $1`,
    [capId],
  );
  return { routes: rows[0].routes, routesAbove: rows[0].above };
}

/**
 * Brings down to the cap every active route it applies to that is priced above it, and the trips of
 * those routes still on sale (SRS 4.3: no seat is sold above the legal fare). Trips priced on their
 * own (express trips) come down too. Tickets already paid keep their price. Returns each route
 * lowered with its old price.
 */
export async function lowerPricesToCap(
  capId: string,
  q: Queryable = db(),
): Promise<{
  routes: { route_id: string; company_id: string; old_price: number; cap: number }[];
  trips: number;
}> {
  const applies = `with ${ROUTE_CAPS}
    select rc.route_id, f.base_price_rwf as cap
    from route_caps rc join location_fares f on f.id = rc.cap_id where rc.cap_id = $1`;
  const trips = await q.query(
    `update trips t set price_rwf = a.cap from (${applies}) a
     where t.route_id = a.route_id and t.price_rwf > a.cap
       and t.status in ('scheduled', 'boarding') and t.departure_time > now()`,
    [capId],
  );
  const { rows } = await q.query<{ route_id: string; company_id: string; old_price: number; cap: number }>(
    `with a as (${applies}), old as (select r.id, r.price_rwf from routes r join a on a.route_id = r.id)
     update routes r set price_rwf = a.cap from a, old
     where r.id = a.route_id and old.id = r.id and r.price_rwf > a.cap
     returning r.id as route_id, r.company_id, old.price_rwf as old_price, a.cap`,
    [capId],
  );
  return { routes: rows, trips: trips.rowCount ?? 0 };
}

import { db, type Queryable } from "../db";

export interface LocationRow {
  id: string;
  name: string;
  is_terminal: boolean;
  is_active: boolean;
  district: string;
  province: string;
}

export async function findLocationById(
  id: string,
  q: Queryable = db(),
): Promise<{ id: string; name: string; is_terminal: boolean; is_active: boolean } | null> {
  const { rows } = await q.query<{ id: string; name: string; is_terminal: boolean; is_active: boolean }>(
    "select id, name, is_terminal, is_active from locations where id = $1",
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Every pair of active stops with a RURA fare between them, in either direction: the journeys that
 * exist. Each pair comes once, smaller id first.
 */
export async function findConnectedPairs(): Promise<[string, string][]> {
  const { rows } = await db().query<{ a: string; b: string }>(
    `select distinct least(f.origin_id, f.destination_id) as a, greatest(f.origin_id, f.destination_id) as b
     from location_fares f
     join locations o on o.id = f.origin_id and o.is_active
     join locations d on d.id = f.destination_id and d.is_active
     order by a, b`,
  );
  return rows.map((r) => [r.a, r.b]);
}

/** Every stop with its district and province, bus parks first. */
export async function findAllLocations(): Promise<LocationRow[]> {
  const { rows } = await db().query<LocationRow>(
    `select l.id, l.name, l.is_terminal, l.is_active, d.name as district, p.name as province
     from locations l
     join districts d on d.id = l.district_id
     join provinces p on p.id = d.province_id
     order by l.is_terminal desc, l.name`,
  );
  return rows;
}

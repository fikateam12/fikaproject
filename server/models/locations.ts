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

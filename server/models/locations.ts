import { db } from "../db";

export interface LocationRow {
  id: string;
  name: string;
  is_terminal: boolean;
  is_active: boolean;
  district: string;
  province: string;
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

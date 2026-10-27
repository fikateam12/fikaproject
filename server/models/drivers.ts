import { db, type Queryable } from "../db";

export interface DriverRow {
  id: string;
  company_id: string;
  full_name: string;
  phone_number: string;
  license_number: string;
  status: "available" | "inactive";
  created_at: Date;
  upcoming_trips: number;
}

const SELECT_DRIVER = `select d.id, d.company_id, d.full_name, d.phone_number, d.license_number, d.status, d.created_at,
  (select count(*)::int from trips t where t.driver_id = d.id and t.status in ('scheduled', 'boarding')
     and t.departure_time > now()) as upcoming_trips
  from drivers d`;

export async function findDriversByCompany(companyId: string, q: Queryable = db()): Promise<DriverRow[]> {
  const { rows } = await q.query<DriverRow>(
    `${SELECT_DRIVER} where d.company_id = $1 order by d.status, d.full_name`,
    [companyId],
  );
  return rows;
}

export async function findDriverById(id: string, q: Queryable = db()): Promise<DriverRow | null> {
  return (await q.query<DriverRow>(`${SELECT_DRIVER} where d.id = $1`, [id])).rows[0] ?? null;
}

export async function insertDriver(
  input: { companyId: string; name: string; phone: string; licenseNumber: string },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    "insert into drivers (company_id, full_name, phone_number, license_number) values ($1, $2, $3, $4) returning id",
    [input.companyId, input.name, input.phone, input.licenseNumber],
  );
  return rows[0].id;
}

export async function updateDriver(
  id: string,
  input: { name?: string; phone?: string; licenseNumber?: string; status?: DriverRow["status"] },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update drivers set
       full_name = coalesce($2, full_name),
       phone_number = coalesce($3, phone_number),
       license_number = coalesce($4, license_number),
       status = coalesce($5, status)
     where id = $1`,
    [id, input.name ?? null, input.phone ?? null, input.licenseNumber ?? null, input.status ?? null],
  );
}

import { db, type Queryable } from "../db";

/** A recurring departure (route_schedules) with its route, bus and driver. */
export interface TimetableRow {
  id: string;
  company_id: string;
  route_id: string;
  origin_id: string;
  origin_name: string;
  dest_id: string;
  dest_name: string;
  price_rwf: number;
  est_minutes: number | null;
  route_active: boolean;
  /** Local time in Kigali, "HH:MM". */
  departure_time: string;
  days_of_week: string;
  is_active: boolean;
  bus_id: string;
  plate_number: string;
  total_seats: number;
  bus_status: string;
  driver_id: string;
  driver_name: string;
  driver_status: string;
}

const SELECT_TIMETABLE = `select rs.id, r.company_id, rs.route_id, r.origin_id, o.name as origin_name, r.dest_id,
  d.name as dest_name, r.price_rwf, r.est_minutes, r.is_active as route_active,
  to_char(rs.departure_time, 'HH24:MI') as departure_time, rs.days_of_week, rs.is_active,
  rs.bus_id, b.plate_number, b.total_seats, b.status as bus_status,
  rs.driver_id, dr.full_name as driver_name, dr.status as driver_status
  from route_schedules rs
  join routes r on r.id = rs.route_id
  join locations o on o.id = r.origin_id
  join locations d on d.id = r.dest_id
  join buses b on b.id = rs.bus_id
  join drivers dr on dr.id = rs.driver_id`;

export async function findTimetablesByCompany(
  companyId: string,
  q: Queryable = db(),
): Promise<TimetableRow[]> {
  const { rows } = await q.query<TimetableRow>(
    `${SELECT_TIMETABLE} where r.company_id = $1 order by not rs.is_active, o.name, d.name, rs.departure_time`,
    [companyId],
  );
  return rows;
}

export async function findTimetableById(id: string, q: Queryable = db()): Promise<TimetableRow | null> {
  return (await q.query<TimetableRow>(`${SELECT_TIMETABLE} where rs.id = $1`, [id])).rows[0] ?? null;
}

/** Active timetables whose route, bus and driver can all run, for trip generation. */
export async function findRunnableTimetables(q: Queryable = db()): Promise<TimetableRow[]> {
  const { rows } = await q.query<TimetableRow>(
    `${SELECT_TIMETABLE} where rs.is_active and r.is_active and b.status = 'active' and dr.status = 'available'`,
  );
  return rows;
}

export interface TimetableInput {
  routeId: string;
  departureTime: string;
  daysOfWeek: string;
  busId: string;
  driverId: string;
}

export async function insertTimetable(input: TimetableInput, q: Queryable = db()): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into route_schedules (route_id, departure_time, days_of_week, bus_id, driver_id)
     values ($1, $2::time, $3, $4, $5) returning id`,
    [input.routeId, input.departureTime, input.daysOfWeek, input.busId, input.driverId],
  );
  return rows[0].id;
}

export async function updateTimetable(
  id: string,
  input: Partial<Omit<TimetableInput, "routeId">> & { active?: boolean },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update route_schedules set
       departure_time = coalesce($2::time, departure_time),
       days_of_week = coalesce($3, days_of_week),
       bus_id = coalesce($4, bus_id),
       driver_id = coalesce($5, driver_id),
       is_active = coalesce($6, is_active)
     where id = $1`,
    [
      id,
      input.departureTime ?? null,
      input.daysOfWeek ?? null,
      input.busId ?? null,
      input.driverId ?? null,
      input.active ?? null,
    ],
  );
}

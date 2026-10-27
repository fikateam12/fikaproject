import { db, type Queryable } from "../db";

/** A bus company account (Transport Operator Admin or Station Desk Agent) with its company and station. */
export interface StaffRow {
  id: string;
  company_id: string;
  role: "operator_admin" | "station_agent";
  full_name: string;
  phone_number: string | null;
  email: string | null;
  password_hash: string;
  is_active: boolean;
  station_id: string | null;
  station_name: string | null;
  company_name: string;
  company_approved: boolean;
  company_suspended: boolean;
}

const SELECT_STAFF = `select s.id, s.company_id, s.role, s.full_name, s.phone_number, s.email, s.password_hash,
  s.is_active, s.station_id, l.name as station_name, c.name as company_name,
  c.is_approved as company_approved, c.is_suspended as company_suspended
  from company_staff s
  join companies c on c.id = s.company_id
  left join locations l on l.id = s.station_id`;

export async function findStaffById(id: string, q: Queryable = db()): Promise<StaffRow | null> {
  return (await q.query<StaffRow>(`${SELECT_STAFF} where s.id = $1`, [id])).rows[0] ?? null;
}

/** By phone number or email, whichever the person signs in with. */
export async function findStaffByLogin(login: { phone?: string; email?: string }, q: Queryable = db()) {
  const { rows } = await q.query<StaffRow>(
    `${SELECT_STAFF} where s.phone_number = $1 or lower(s.email) = lower($2)`,
    [login.phone ?? null, login.email ?? null],
  );
  return rows[0] ?? null;
}

export async function touchStaffLogin(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update company_staff set last_login_at = now() where id = $1", [id]);
}

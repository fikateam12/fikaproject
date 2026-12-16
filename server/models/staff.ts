import type { DeskPermission } from "../../shared/permissions";
import { db, type Queryable } from "../db";

export type StaffRole = "operator_admin" | "branch_manager" | "station_agent";

/** A bus company account (Transport Operator Admin or Station Desk Agent) with its company and station. */
export interface StaffRow {
  id: string;
  company_id: string;
  role: StaffRole;
  full_name: string;
  phone_number: string | null;
  email: string | null;
  password_hash: string;
  is_active: boolean;
  station_id: string | null;
  station_name: string | null;
  /** Desk operators: the parts of the role this person has; null = all of them. */
  desk_permissions: DeskPermission[] | null;
  company_name: string;
  company_approved: boolean;
  company_suspended: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

const SELECT_STAFF = `select s.id, s.company_id, s.role, s.full_name, s.phone_number, s.email, s.password_hash,
  s.is_active, s.station_id, l.name as station_name, s.desk_permissions, c.name as company_name,
  c.is_approved as company_approved, c.is_suspended as company_suspended, s.last_login_at, s.created_at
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

/** The staff of a company, managers first. */
/** The company's staff, optionally only some roles and only one bus park. */
export async function findStaffByCompany(
  companyId: string,
  filter: { roles?: StaffRole[]; stationId?: string | null } = {},
  q: Queryable = db(),
): Promise<StaffRow[]> {
  const { rows } = await q.query<StaffRow>(
    `${SELECT_STAFF} where s.company_id = $1 and ($2::text[] is null or s.role = any($2))
       and ($3::uuid is null or s.station_id = $3)
     order by s.role, s.full_name`,
    [companyId, filter.roles ?? null, filter.stationId ?? null],
  );
  return rows;
}

export interface StaffInput {
  companyId: string;
  role: StaffRole;
  name: string;
  phone: string | null;
  email: string | null;
  passwordHash: string;
  stationId: string | null;
  deskPermissions?: DeskPermission[] | null;
}

export async function insertStaff(input: StaffInput, q: Queryable = db()): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into company_staff (company_id, role, full_name, phone_number, email, password_hash, station_id, desk_permissions)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [
      input.companyId,
      input.role,
      input.name,
      input.phone,
      input.email,
      input.passwordHash,
      input.role === "operator_admin" ? null : input.stationId,
      input.role === "station_agent" ? (input.deskPermissions ?? null) : null,
    ],
  );
  return rows[0].id;
}

/** Changes the fields that are given; phone or email null removes it. */
export async function updateStaff(
  id: string,
  input: {
    name?: string;
    phone?: string | null;
    email?: string | null;
    stationId?: string;
    active?: boolean;
    /** Desk operators only; null gives back the whole role. */
    deskPermissions?: DeskPermission[] | null;
  },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update company_staff set
       full_name = coalesce($2, full_name),
       phone_number = case when $3 then $4 else phone_number end,
       email = case when $5 then $6 else email end,
       station_id = case when role <> 'operator_admin' then coalesce($7::uuid, station_id) else station_id end,
       is_active = coalesce($8, is_active),
       desk_permissions = case when $9 and role = 'station_agent' then $10::text[] else desk_permissions end,
       updated_at = now()
     where id = $1`,
    [
      id,
      input.name ?? null,
      input.phone !== undefined,
      input.phone ?? null,
      input.email !== undefined,
      input.email ?? null,
      input.stationId ?? null,
      input.active ?? null,
      input.deskPermissions !== undefined,
      input.deskPermissions ?? null,
    ],
  );
}

export async function setStaffPassword(id: string, passwordHash: string, q: Queryable = db()): Promise<void> {
  await q.query("update company_staff set password_hash = $2, updated_at = now() where id = $1", [
    id,
    passwordHash,
  ]);
}

export async function touchStaffLogin(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update company_staff set last_login_at = now() where id = $1", [id]);
}

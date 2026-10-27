import { db, type Queryable } from "../db";

/** A FIKA admin (admins) with the name of its role (admin_roles). */
export interface AdminRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  role_id: string;
  role_name: string;
  is_active: boolean;
}

const SELECT_ADMIN = `select a.id, a.full_name, a.email, a.password_hash, a.role_id, r.name as role_name, a.is_active
  from admins a join admin_roles r on r.id = a.role_id`;

export async function findAdminById(id: string, q: Queryable = db()): Promise<AdminRow | null> {
  return (await q.query<AdminRow>(`${SELECT_ADMIN} where a.id = $1`, [id])).rows[0] ?? null;
}

export async function findAdminByEmail(email: string, q: Queryable = db()): Promise<AdminRow | null> {
  return (
    (await q.query<AdminRow>(`${SELECT_ADMIN} where lower(a.email) = lower($1)`, [email])).rows[0] ?? null
  );
}

export async function findRolePermissions(roleId: string, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query<{ permission: string }>(
    "select permission from admin_role_permissions where role_id = $1 order by permission",
    [roleId],
  );
  return rows.map((r) => r.permission);
}

export async function setAdminPassword(id: string, passwordHash: string, q: Queryable = db()): Promise<void> {
  await q.query("update admins set password_hash = $2 where id = $1", [id, passwordHash]);
}

export async function touchAdminLogin(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update admins set last_login_at = now() where id = $1", [id]);
}

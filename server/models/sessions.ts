import type { AccountType } from "../../shared/constants";
import { db, type Queryable } from "../db";

// Refresh-token sessions. Passengers use user_sessions, company staff and field agents share
// staff_sessions, admins use admin_sessions. refresh_token holds a SHA-256 of the token.

const STORE: Record<AccountType, { table: string; column: string }> = {
  user: { table: "user_sessions", column: "user_id" },
  staff: { table: "staff_sessions", column: "staff_id" },
  agent: { table: "staff_sessions", column: "agent_id" },
  admin: { table: "admin_sessions", column: "admin_id" },
};

export interface SessionRow {
  id: string;
  account_id: string;
  expires_at: Date;
  revoked: boolean;
  /** Seconds since a refresh replaced this session; null if it never was. */
  replaced_seconds_ago: number | null;
}

export async function insertSession(
  type: AccountType,
  accountId: string,
  tokenHash: string,
  expiresAt: Date,
  ip: string | null,
  q: Queryable = db(),
): Promise<void> {
  const { table, column } = STORE[type];
  await q.query(
    `insert into ${table} (${column}, refresh_token, expires_at, ip_address) values ($1, $2, $3, $4)`,
    [accountId, tokenHash, expiresAt, ip?.slice(0, 45) ?? null],
  );
}

export async function findSessionByToken(
  type: AccountType,
  tokenHash: string,
  q: Queryable = db(),
): Promise<SessionRow | null> {
  const { table, column } = STORE[type];
  const { rows } = await q.query<SessionRow>(
    `select id, ${column} as account_id, expires_at, revoked,
       extract(epoch from now() - replaced_at)::float8 as replaced_seconds_ago
     from ${table} where refresh_token = $1 and ${column} is not null`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

/** Revokes one session (signing out); false when it was already revoked. */
export async function revokeSession(type: AccountType, id: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query(
    `update ${STORE[type].table} set revoked = true where id = $1 and not revoked`,
    [id],
  );
  return rowCount === 1;
}

/** Retires a session whose token a refresh replaced; false when a parallel refresh did it first. */
export async function replaceSession(type: AccountType, id: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query(
    `update ${STORE[type].table} set revoked = true, replaced_at = now() where id = $1 and not revoked`,
    [id],
  );
  return rowCount === 1;
}

/** Signs out every member of a bus company's staff (the company was suspended). */
export async function revokeCompanySessions(companyId: string, q: Queryable = db()): Promise<void> {
  await q.query(
    `update staff_sessions set revoked = true
     where not revoked and staff_id in (select id from company_staff where company_id = $1)`,
    [companyId],
  );
}

export async function revokeAccountSessions(
  type: AccountType,
  accountId: string,
  q: Queryable = db(),
): Promise<void> {
  const { table, column } = STORE[type];
  await q.query(`update ${table} set revoked = true where ${column} = $1 and not revoked`, [accountId]);
}

import { db, type Queryable } from "../db";

/** A passenger account (users) with its preferred language (user_preferences). */
export interface UserRow {
  id: string;
  full_name: string | null;
  phone_number: string;
  email: string | null;
  password_hash: string | null;
  is_verified: boolean;
  is_active: boolean;
  registration_channel: string;
  language: string | null;
  created_at: Date;
}

const SELECT_USER = `select u.id, u.full_name, u.phone_number, u.email, u.password_hash, u.is_verified, u.is_active,
  u.registration_channel, p.language, u.created_at
  from users u left join user_preferences p on p.user_id = u.id`;

export async function findUserById(id: string, q: Queryable = db()): Promise<UserRow | null> {
  return (await q.query<UserRow>(`${SELECT_USER} where u.id = $1`, [id])).rows[0] ?? null;
}

export async function findUserByPhone(phone: string, q: Queryable = db()): Promise<UserRow | null> {
  return (await q.query<UserRow>(`${SELECT_USER} where u.phone_number = $1`, [phone])).rows[0] ?? null;
}

export async function findUserByEmail(email: string, q: Queryable = db()): Promise<UserRow | null> {
  return (await q.query<UserRow>(`${SELECT_USER} where lower(u.email) = lower($1)`, [email])).rows[0] ?? null;
}

export async function insertUser(
  input: {
    fullName: string | null;
    phone: string;
    email: string | null;
    passwordHash: string | null;
    channel: "web" | "ussd" | "desk" | "agent";
    agentId?: string | null;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into users (full_name, phone_number, email, password_hash, registration_channel, registered_by_agent_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [input.fullName, input.phone, input.email, input.passwordHash, input.channel, input.agentId ?? null],
  );
  return rows[0].id;
}

/**
 * The passenger with this number, created when there is none yet: someone booking by USSD (the network
 * proves the number, so the account is verified), at a station desk, through a field agent, or in
 * the web app without an account.
 */
export async function findOrCreatePassenger(
  input: {
    phone: string;
    name: string | null;
    channel: "ussd" | "desk" | "agent" | "web";
    agentId?: string | null;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into users (full_name, phone_number, registration_channel, registered_by_agent_id, is_verified)
     values ($1, $2, $3, $4, $5)
     on conflict (phone_number) do update set full_name = coalesce(users.full_name, excluded.full_name)
     returning id`,
    [input.name, input.phone, input.channel, input.agentId ?? null, input.channel === "ussd"],
  );
  return rows[0].id;
}

/** Web registration over an account that exists but was never confirmed or has no password yet. */
export async function updateUserRegistration(
  id: string,
  input: { fullName: string; email: string | null; passwordHash: string },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "update users set full_name = $2, email = coalesce($3, email), password_hash = $4, updated_at = now() where id = $1",
    [id, input.fullName, input.email, input.passwordHash],
  );
}

/** Changes the fields that are given; email null removes it. */
export async function updateUserProfile(
  id: string,
  input: { fullName?: string; email?: string | null },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update users set
       full_name = case when $2 then $3 else full_name end,
       email = case when $4 then $5 else email end,
       updated_at = now()
     where id = $1`,
    [
      id,
      input.fullName !== undefined,
      input.fullName ?? null,
      input.email !== undefined,
      input.email ?? null,
    ],
  );
}

export async function setUserPassword(id: string, passwordHash: string, q: Queryable = db()): Promise<void> {
  await q.query("update users set password_hash = $2, updated_at = now() where id = $1", [id, passwordHash]);
}

export async function markUserVerified(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update users set is_verified = true, updated_at = now() where id = $1", [id]);
}

export async function upsertUserLanguage(
  userId: string,
  language: string,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `insert into user_preferences (user_id, language) values ($1, $2)
     on conflict (user_id) do update set language = excluded.language, updated_at = now()`,
    [userId, language],
  );
}

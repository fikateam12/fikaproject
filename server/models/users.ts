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
  google_sub: string | null;
  language: string | null;
  created_at: Date;
}

const SELECT_USER = `select u.id, u.full_name, u.phone_number, u.email, u.password_hash, u.is_verified, u.is_active,
  u.registration_channel, u.google_sub, p.language, u.created_at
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

export async function findUserByGoogleSub(sub: string, q: Queryable = db()): Promise<UserRow | null> {
  return (await q.query<UserRow>(`${SELECT_USER} where u.google_sub = $1`, [sub])).rows[0] ?? null;
}

/**
 * Links a Google account to a passenger whose phone number was just confirmed: the number is now
 * proven, and a missing name or email is taken from Google (the email only when no one else has it).
 */
export async function linkGoogleAccount(
  id: string,
  google: { sub: string; name: string | null; email: string | null },
  q: Queryable = db(),
): Promise<void> {
  // Another passenger linked this Google account before: it moves to the number just confirmed.
  await q.query("update users set google_sub = null, updated_at = now() where google_sub = $1 and id <> $2", [
    google.sub,
    id,
  ]);
  await q.query(
    `update users set
       google_sub = $2,
       is_verified = true,
       full_name = coalesce(full_name, $3),
       email = case
         when email is null and $4::text is not null
           and not exists (select 1 from users o where lower(o.email) = lower($4) and o.id <> $1)
         then $4 else email end,
       updated_at = now()
     where id = $1`,
    [id, google.sub, google.name, google.email],
  );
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

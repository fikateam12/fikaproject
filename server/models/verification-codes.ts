import { db, type Queryable } from "../db";

export type CodeType = "registration" | "password_reset" | "phone_change";

export interface CodeRow {
  id: string;
  code: string;
  attempts: number;
  expires_at: Date;
  created_at: Date;
}

/** codeHash is a keyed hash of the code; the code itself is only ever sent by SMS. */
export async function insertVerificationCode(
  userId: string,
  type: CodeType,
  codeHash: string,
  expiresAt: Date,
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    "insert into verification_codes (user_id, type, code, expires_at) values ($1, $2, $3, $4) returning id",
    [userId, type, codeHash, expiresAt],
  );
  return rows[0].id;
}

export async function deleteVerificationCode(id: string, q: Queryable = db()): Promise<void> {
  await q.query("delete from verification_codes where id = $1", [id]);
}

/** The most recent code of this type that has not been used yet. */
export async function findLatestOpenCode(
  userId: string,
  type: CodeType,
  q: Queryable = db(),
): Promise<CodeRow | null> {
  const { rows } = await q.query<CodeRow>(
    `select id, code, attempts, expires_at, created_at from verification_codes
     where user_id = $1 and type = $2 and not used order by created_at desc limit 1`,
    [userId, type],
  );
  return rows[0] ?? null;
}

/** How many codes of this type were sent since a moment, and when the first and last were sent. */
export async function codeStats(userId: string, type: CodeType, since: Date, q: Queryable = db()) {
  const { rows } = await q.query<{ count: number; first_at: Date | null; last_at: Date | null }>(
    `select count(*)::int as count, min(created_at) as first_at, max(created_at) as last_at
     from verification_codes where user_id = $1 and type = $2 and created_at > $3`,
    [userId, type, since],
  );
  return rows[0];
}

/** Retires every unused code of this type, so only the newest one sent can ever be used. */
export async function closeOpenCodes(userId: string, type: CodeType, q: Queryable = db()): Promise<void> {
  await q.query("update verification_codes set used = true where user_id = $1 and type = $2 and not used", [
    userId,
    type,
  ]);
}

/**
 * Counts one attempt at entering the code and returns the new count, or null once maxAttempts
 * were already made. The update is atomic, so parallel guesses cannot exceed the limit.
 */
export async function useCodeAttempt(
  id: string,
  maxAttempts: number,
  q: Queryable = db(),
): Promise<number | null> {
  const { rows } = await q.query<{ attempts: number }>(
    "update verification_codes set attempts = attempts + 1 where id = $1 and attempts < $2 returning attempts",
    [id, maxAttempts],
  );
  return rows[0]?.attempts ?? null;
}

/** Marks the code used; false when another request used it first. */
export async function claimCode(id: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query("update verification_codes set used = true where id = $1 and not used", [
    id,
  ]);
  return rowCount === 1;
}

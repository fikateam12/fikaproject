import { db, type Queryable } from "../db";

/** Counts one request against key in the window starting at windowStart; returns the count so far. */
export async function hitRateLimit(key: string, windowStart: Date, q: Queryable = db()): Promise<number> {
  const { rows } = await q.query<{ hits: number }>(
    `insert into rate_limits (key, window_start, hits) values ($1, $2, 1)
     on conflict (key) do update set
       hits = case when rate_limits.window_start = excluded.window_start then rate_limits.hits + 1 else 1 end,
       window_start = excluded.window_start
     returning hits`,
    [key.slice(0, 200), windowStart],
  );
  return rows[0].hits;
}

export async function deleteRateLimitsBefore(before: Date, q: Queryable = db()): Promise<number> {
  return (await q.query("delete from rate_limits where window_start < $1", [before])).rowCount ?? 0;
}

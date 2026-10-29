import { db, type Queryable } from "../db";

/**
 * Claims a job's turn: true when it last started at least `everySeconds` ago (or never), and then
 * records that it starts now. Two instances claiming at once can't both win. A second of slack keeps
 * a 5-second timer from missing every other turn.
 */
export async function claimJob(name: string, everySeconds: number, q: Queryable = db()): Promise<boolean> {
  const { rows } = await q.query(
    `insert into job_runs (name, every_seconds, last_started_at) values ($1, $2, now())
     on conflict (name) do update set last_started_at = now(), every_seconds = excluded.every_seconds
     where job_runs.last_started_at is null
        or job_runs.last_started_at <= now() - make_interval(secs => $2 - 1)
     returning name`,
    [name, everySeconds],
  );
  return rows.length > 0;
}

export async function finishJob(
  name: string,
  outcome: { result: string | null; error: string | null },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "update job_runs set last_finished_at = now(), last_result = $2, last_error = $3 where name = $1",
    [name, outcome.result, outcome.error],
  );
}

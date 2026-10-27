import { db, type Queryable } from "../db";

/** All app_settings rows as key/value text. */
export async function findAllSettings(q: Queryable = db()): Promise<{ key: string; value: string }[]> {
  const { rows } = await q.query<{ key: string; value: string }>("select key, value from app_settings");
  return rows;
}

export async function upsertSetting(
  key: string,
  value: string,
  adminId: string | null,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `insert into app_settings (key, value, updated_by) values ($1, $2, $3)
     on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
    [key, value, adminId],
  );
}

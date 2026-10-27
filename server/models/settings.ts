import { db } from "../db";

/** All app_settings rows as key/value text. */
export async function findAllSettings(): Promise<{ key: string; value: string }[]> {
  const { rows } = await db().query<{ key: string; value: string }>("select key, value from app_settings");
  return rows;
}

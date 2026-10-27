import fs from "node:fs";
import path from "node:path";
import { db } from "../db";
import { errorFields, logger } from "../lib/logger";

// Applies the SQL files in this folder (001_schema.sql, 002_….sql, …) in name order. Each file runs
// once, inside a transaction, and is recorded in the schema_migrations table. To change the
// database later, add a new numbered file; never edit one that was already applied.

/** Applies the migrations that have not run yet and returns their file names. */
export async function applyMigrations(): Promise<string[]> {
  await db().query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const { rows } = await db().query<{ name: string }>("select name from schema_migrations");
  const applied = new Set(rows.map((r) => r.name));
  const files = fs
    .readdirSync(__dirname)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (!files.length) logger.warn("No SQL files yet: add the schema to server/migrations as 001_schema.sql");
  const pending = files.filter((f) => !applied.has(f));
  for (const file of pending) {
    logger.info(`Applying ${file}…`);
    const client = await db().connect();
    try {
      await client.query("begin");
      await client.query(fs.readFileSync(path.join(__dirname, file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw new Error(`${file} failed: ${errorFields(err).error}`);
    } finally {
      client.release();
    }
  }
  return pending;
}

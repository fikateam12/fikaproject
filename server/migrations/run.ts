import fs from "node:fs";
import path from "node:path";
import { closeDatabase, connectDatabase, db } from "../db";
import { errorFields, logger } from "../lib/logger";

// npm run db:migrate: applies the SQL files in this folder (001_schema.sql, 002_….sql, …) in name
// order. Each file runs once, inside a transaction, and is recorded in the schema_migrations table.
// To change the database later, add a new numbered file; never edit one that was already applied.

async function main() {
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL in .env first");
  try {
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
    for (const file of files.filter((f) => !applied.has(f))) {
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
    logger.info("Migrations up to date");
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  logger.error("Migration failed", errorFields(err));
  process.exit(1);
});

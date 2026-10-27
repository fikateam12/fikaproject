import { closeDatabase, connectDatabase } from "../db";
import { errorFields, logger } from "../lib/logger";
import { applyMigrations } from "./migrate";

// npm run db:migrate: brings the database in DATABASE_URL up to date (see migrate.ts).

async function main() {
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL in .env first");
  try {
    const applied = await applyMigrations();
    logger.info(applied.length ? `Applied ${applied.length} migration(s)` : "Migrations up to date");
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  logger.error("Migration failed", errorFields(err));
  process.exit(1);
});

import { closeDatabase, connectDatabase } from "../../server/db";
import { applyMigrations } from "../../server/migrations/migrate";

/**
 * Starts an in-memory PostgreSQL (PGlite) on the port in DATABASE_URL (see env.ts), connects the
 * API's pool to it and applies every migration. Returns a function that shuts it all down.
 * PGlite runs every connection in one session, so it suits sequential tests, not concurrency tests.
 */
export async function startTestDatabase(): Promise<() => Promise<void>> {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || url.hostname !== "127.0.0.1") {
    throw new Error("Tests only run against their own local database: import tests/helpers/env first");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const pglite = await PGlite.create();
  // The pool replaces a connection after any query error, so a new one must be able to open while
  // the old one closes. The API still uses one connection at a time (DATABASE_POOL_MAX=1 in env.ts).
  const server = new PGLiteSocketServer({
    db: pglite,
    port: Number(url.port),
    host: "127.0.0.1",
    maxConnections: 8,
  });
  await server.start();
  await connectDatabase();
  await applyMigrations();
  return async () => {
    await closeDatabase();
    await server.stop();
    await pglite.close();
  };
}

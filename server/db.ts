import pg from "pg";
import { config } from "./config";
import { errorFields, logger } from "./lib/logger";

// PostgreSQL connection pool, configured with DATABASE_URL in .env, e.g.
//   postgres://<user>:<password>@<host>:5432/<database>
// The tables come from the SQL files in server/migrations (npm run db:migrate).

let pool: pg.Pool | null = null;

/** The pool, or a client inside a transaction: data models accept either. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

/**
 * Opens the connection pool and checks that the database answers. Without DATABASE_URL (allowed in
 * development only) nothing is opened and false is returned.
 */
export async function connectDatabase(): Promise<boolean> {
  if (!config.databaseUrl) {
    if (config.isProd) throw new Error("DATABASE_URL is required in production");
    return false;
  }
  pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    connectionTimeoutMillis: 15_000,
  });
  // Errors on idle connections (e.g. the database restarted) are logged instead of crashing the API.
  pool.on("error", (err) => logger.error("PostgreSQL connection error", errorFields(err)));
  const { rows } = await pool.query<{ database: string; version: string }>(
    "select current_database() as database, current_setting('server_version') as version",
  );
  logger.info("Connected to PostgreSQL", rows[0]);
  return true;
}

/**
 * True when no database connection could be had in time: every connection of the pool stayed busy
 * (a surge of checkouts) or the database didn't answer. The request may be tried again.
 */
export function isDatabaseBusy(err: unknown): boolean {
  const message = (err as Error)?.message ?? "";
  return (
    message === "timeout exceeded when trying to connect" ||
    message === "Connection terminated due to connection timeout"
  );
}

/** The connection pool, for queries: db().query("select … where id = $1", [id]). */
export function db(): pg.Pool {
  if (!pool) throw new Error("No database connection: set DATABASE_URL in .env");
  return pool;
}

/**
 * Runs fn in one database transaction: everything is committed together, or rolled back together
 * if any step fails (SRS 3.2). Use the client it receives for every query of the transaction.
 */
export async function transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  // The pool stops listening for errors on a client while it is checked out. A connection that
  // drops mid-transaction fails its query, and also emits "error", which would crash the API
  // unless something listens; the broken client is then discarded instead of reused.
  let broken: Error | undefined;
  const onError = (err: Error) => {
    broken = err;
    logger.warn("PostgreSQL connection lost during a transaction", errorFields(err));
  };
  client.on("error", onError);
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.off("error", onError);
    client.release(broken);
  }
}

export async function databaseStatus(): Promise<"up" | "down" | "not_configured"> {
  if (!pool) return "not_configured";
  try {
    await pool.query("select 1");
    return "up";
  } catch {
    return "down";
  }
}

export async function closeDatabase(): Promise<void> {
  await pool?.end();
  pool = null;
}

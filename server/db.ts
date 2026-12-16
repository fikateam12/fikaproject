import pg from "pg";

// Money totals are summed as bigint, so they can pass 2.1 billion RWF (the integer limit). pg returns
// bigint as text by default; FIKA's amounts stay far below 2^53, so a JavaScript number holds them
// exactly. (The audit log's bigint sequence is selected as text on purpose.)
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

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
 * The URL as is; or, with a CA certificate given as text (DATABASE_CA_CERT, for hosts without the
 * certs/ folder), the URL without its SSL settings and TLS verified against that certificate.
 */
function connectionOptions(url: string, caCert: string | undefined): pg.PoolConfig {
  if (!caCert) return { connectionString: url };
  const parsed = new URL(url);
  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey", "ssl"]) parsed.searchParams.delete(key);
  return { connectionString: parsed.toString(), ssl: { ca: caCert, rejectUnauthorized: true } };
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
    ...connectionOptions(config.databaseUrl, config.databaseCaCert),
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

let connecting: Promise<boolean> | null = null;
// Next.js loads this module once for the API route and again for server-rendered pages: they share
// one pool through the process, so an instance never holds more than DATABASE_POOL_MAX connections.
const shared = globalThis as { fikaPool?: Promise<pg.Pool | null> };

/**
 * Opens the pool on first use, once per process, for hosts where the API starts with a request
 * (Next.js on Vercel). Concurrent first requests share the attempt; a failed one is retried by the
 * next request.
 */
export function ensureDatabase(): Promise<boolean> {
  if (pool) return Promise.resolve(true);
  connecting ??= (async () => {
    shared.fikaPool ??= connectDatabase().then((ok) => (ok ? pool : null));
    try {
      pool = await shared.fikaPool;
      return pool !== null;
    } catch (err) {
      shared.fikaPool = undefined;
      throw err;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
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
  connecting = null;
  shared.fikaPool = undefined;
}

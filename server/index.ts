import http from "node:http";
import { createApp } from "./app";
import { config } from "./config";
import { closeDatabase, connectDatabase } from "./db";
import { errorFields, logger } from "./lib/logger";
import { closeRealtime, initRealtime } from "./realtime";
import { runDueJobs } from "./services/jobs";
import { flushApiRequests } from "./services/telemetry";

/** Runs a background job on an interval; a run never overlaps the previous one. */
function every(ms: number, name: string, job: () => Promise<unknown>): void {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    job()
      .catch((err) => logger.warn(`${name} failed`, errorFields(err)))
      .finally(() => {
        running = false;
      });
  }, ms).unref();
}

async function main() {
  if (config.usingDevSecrets && !config.isProd) {
    logger.warn("JWT_SECRET / TICKET_SECRET not set: using development secrets. Set them before deploying.");
  }
  if (await connectDatabase()) {
    // The background jobs (server/services/jobs.ts) check every 5 seconds which of them are due; the
    // requests this instance logged are written every 5 seconds too.
    every(5_000, "Background jobs", runDueJobs);
  } else {
    logger.warn("No DATABASE_URL set: the API runs without a database and only answers its health check.");
  }

  const app = createApp();
  const server = http.createServer(app);
  initRealtime(server);

  server.listen(config.port, () => {
    logger.info(`FIKA API listening on http://localhost:${config.port} (${config.env})`);
  });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info(`${signal} received, shutting down…`);
    server.close();
    await closeRealtime();
    await flushApiRequests().catch(() => 0);
    await closeDatabase();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("API failed to start", errorFields(err));
  process.exit(1);
});

import http from "node:http";
import { createApp } from "./app";
import { config } from "./config";
import { closeDatabase, connectDatabase } from "./db";
import { errorFields, logger } from "./lib/logger";
import { closeRealtime, initRealtime } from "./realtime";
import { purgeRateLimits } from "./services/rate-limits";
import { runTripGeneration } from "./services/timetables";

async function main() {
  if (config.usingDevSecrets && !config.isProd) {
    logger.warn("JWT_SECRET / TICKET_SECRET not set: using development secrets. Set them before deploying.");
  }
  if (await connectDatabase()) {
    // Rate-limit counters are only needed for their current minute.
    setInterval(() => {
      purgeRateLimits().catch((err) => logger.warn("Rate limit cleanup failed", errorFields(err)));
    }, 10 * 60_000).unref();
    // Timetables keep two weeks of trips ahead (SRS 4.1).
    const generateTrips = () =>
      runTripGeneration()
        .then((n) => n > 0 && logger.info(`Generated ${n} trip(s) from timetables`))
        .catch((err) => logger.warn("Trip generation failed", errorFields(err)));
    void generateTrips();
    setInterval(generateTrips, 60 * 60_000).unref();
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

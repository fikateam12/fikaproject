import http from "node:http";
import { createApp } from "./app";
import { config } from "./config";
import { closeDatabase, connectDatabase } from "./db";
import { errorFields, logger } from "./lib/logger";
import { closeRealtime, initRealtime } from "./realtime";
import { reconcilePayments } from "./services/clearinghouse";
import { expireStaleHolds, pollPendingPayments } from "./services/payments";
import { purgeRateLimits } from "./services/rate-limits";
import { moveTripsAlong } from "./services/reports";
import { retryDueSms } from "./services/sms";
import { flushApiRequests, prepareApiRequestPartitions } from "./services/telemetry";
import { runTripGeneration } from "./services/timetables";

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
    // Unpaid 60-second seat holds go back on sale (SRS 4.2, 7.1).
    every(5_000, "Seat hold expiry", expireStaleHolds);
    // Live Mobile Money payments whose callback hasn't come are asked about (SRS 7.1).
    every(15_000, "Payment polling", pollPendingPayments);
    // Failed SMS are retried twice within 5 minutes (SRS 7.2).
    every(30_000, "SMS retries", retryDueSms);
    // Trips depart and arrive as their times pass, for the trip lists and driver logs (SRS 2.1).
    every(60_000, "Trip status", moveTripsAlong);
    // Payments, provider callbacks and bookings are compared; mismatches go to the admin (SRS 8.2).
    every(10 * 60_000, "Payment reconciliation", reconcilePayments);
    // API requests are written in batches, for monitoring (SRS 2.1).
    every(5_000, "API request log", flushApiRequests);
    // The request log is split by month; the coming months' partitions are made ahead.
    void prepareApiRequestPartitions().catch((err) =>
      logger.warn("Request log partitions failed", errorFields(err)),
    );
    every(24 * 60 * 60_000, "Request log partitions", prepareApiRequestPartitions);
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

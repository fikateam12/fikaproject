import http from "node:http";
import { createApp } from "./app";
import { config } from "./config";
import { closeDatabase, connectDatabase } from "./db";
import { errorFields, logger } from "./lib/logger";
import { closeRealtime, initRealtime } from "./realtime";

async function main() {
  if (config.usingDevSecrets && !config.isProd) {
    logger.warn("JWT_SECRET / TICKET_SECRET not set: using development secrets. Set them before deploying.");
  }
  if (!(await connectDatabase())) {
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

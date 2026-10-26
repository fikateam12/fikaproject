import express from "express";
import { config } from "./config";
import {
  cors,
  errorHandler,
  notFoundHandler,
  requestContext,
  requestLogger,
  securityHeaders,
} from "./middleware";
import { publicRouter } from "./routes/public";

/** Builds the Express application (also used directly by the integration tests). */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy ? 1 : false);

  app.use(requestContext);
  app.use(securityHeaders);
  app.use(cors);
  app.use(requestLogger);

  app.use(express.json({ limit: "200kb" }));
  app.use(express.urlencoded({ extended: false, limit: "200kb" }));

  app.use("/api/v1", publicRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

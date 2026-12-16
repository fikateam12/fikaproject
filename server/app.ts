import express from "express";
import { config } from "./config";
import { logger } from "./lib/logger";
import { usesDefaultSigninPaths } from "./lib/signin-paths";
import {
  authenticate,
  cors,
  errorHandler,
  notFoundHandler,
  requestContext,
  requestLogger,
  securityHeaders,
} from "./middleware";
import { adminRouter } from "./routes/admin";
import { agentRouter } from "./routes/agent";
import { authRouter } from "./routes/auth";
import { bookingRouter } from "./routes/booking";
import { deskRouter } from "./routes/desk";
import { financeRouter } from "./routes/finance";
import { internalRouter } from "./routes/internal";
import { meRouter } from "./routes/me";
import { operatorRouter } from "./routes/operator";
import { parcelRouter } from "./routes/parcels";
import { partnerRouter } from "./routes/partner";
import { publicRouter } from "./routes/public";
import { telemetryRouter } from "./routes/telemetry";
import { ussdRouter } from "./routes/ussd";

/** Builds the Express application (also used directly by the integration tests). */
export function createApp() {
  if (config.isProd && usesDefaultSigninPaths()) {
    logger.warn(
      "The staff or admin sign-in page uses the address written in the code: set STAFF_SIGNIN_PATH and ADMIN_SIGNIN_PATH before launch.",
    );
  }
  const app = express();
  app.disable("x-powered-by");
  // Number of proxies in front of the API (the web app's /api proxy, a load balancer), so that
  // req.ip is the client's address for the per-IP rate limits.
  app.set("trust proxy", config.trustProxy || false);

  app.use(requestContext);
  app.use(securityHeaders);
  app.use(cors);
  app.use(requestLogger);

  app.use(express.json({ limit: "200kb" }));
  app.use(express.urlencoded({ extended: false, limit: "200kb" }));
  app.use(authenticate);

  app.use("/api/v1", publicRouter);
  app.use("/api/v1", authRouter);
  app.use("/api/v1", meRouter);
  app.use("/api/v1", adminRouter);
  app.use("/api/v1", operatorRouter);
  app.use("/api/v1", bookingRouter);
  app.use("/api/v1", deskRouter);
  app.use("/api/v1", agentRouter);
  app.use("/api/v1", parcelRouter);
  app.use("/api/v1", partnerRouter);
  app.use("/api/v1", financeRouter);
  app.use("/api/v1", telemetryRouter);
  app.use("/api/v1", ussdRouter);
  app.use("/api/v1", internalRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

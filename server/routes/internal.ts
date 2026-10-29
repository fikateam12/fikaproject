import { Router } from "express";
import { config } from "../config";
import { safeEqual } from "../lib/crypto";
import { forbidden } from "../lib/errors";
import { runDueJobs } from "../services/jobs";

// The scheduler's door to the background jobs, for hosts where no process stays up (Vercel). Vercel
// Cron calls it with "Authorization: Bearer <CRON_SECRET>"; an outside scheduler (cron-job.org,
// every minute) can send the same header. Only jobs whose turn has come run.
export const internalRouter = Router();

internalRouter.get("/internal/jobs", async (req, res) => {
  const secret = config.cronSecret;
  const given = (req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
  // Without a secret the route is closed in production; open in development to try it.
  if (secret ? !safeEqual(given, secret) : config.isProd) throw forbidden();
  res.json({ ranAt: new Date().toISOString(), jobs: await runDueJobs() });
});

import type { IncomingMessage, ServerResponse } from "node:http";
import { waitUntil } from "@vercel/functions";
import { createApp } from "./app";
import { ensureDatabase } from "./db";
import { backgroundSettled } from "./lib/background";
import { errorFields, logger } from "./lib/logger";
import { runDueJobsThrottled } from "./services/jobs";
import { flushApiRequests } from "./services/telemetry";

// The API inside Next.js (pages/api/[...path].ts), so the whole of FIKA runs on Vercel: the same
// routes, services and models as the long-running API (server/index.ts), answering on the web app's
// own /api/v1. What the long-running API does with timers happens after each answer instead: the
// work the request started, the request log, and the background jobs whose turn has come
// (server/services/jobs.ts). waitUntil keeps a Vercel function alive until that is done.

let app: ReturnType<typeof createApp> | null = null;

// Next.js gives API routes its own helpers as properties of req and res. Express brings its own
// (req.query, res.json, res.status, …), so Next's are removed and every route sees plain Express.
const NEXT_REQUEST_PROPS = ["query", "body", "cookies", "env", "preview", "previewData", "draftMode"];
const NEXT_RESPONSE_PROPS = [
  "status",
  "json",
  "send",
  "redirect",
  "revalidate",
  "setDraftMode",
  "setPreviewData",
  "clearPreviewData",
];

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await ensureDatabase();
  } catch (err) {
    // The routes then answer that the database is unavailable; the next request tries again.
    logger.error("Database unavailable", errorFields(err));
  }
  for (const prop of NEXT_REQUEST_PROPS) delete (req as unknown as Record<string, unknown>)[prop];
  for (const prop of NEXT_RESPONSE_PROPS) delete (res as unknown as Record<string, unknown>)[prop];
  app ??= createApp();
  const handler = app;
  await new Promise<void>((resolve) => {
    res.once("finish", resolve);
    res.once("close", resolve);
    handler(req as never, res as never);
  });
  waitUntil(afterAnswer());
}

async function afterAnswer(): Promise<void> {
  try {
    await backgroundSettled();
    await flushApiRequests();
    await runDueJobsThrottled();
    await backgroundSettled();
  } catch (err) {
    logger.warn("Work after the answer failed", errorFields(err));
  }
}

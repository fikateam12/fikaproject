import { errorFields, logger } from "../lib/logger";
import { claimJob, finishJob } from "../models/jobs";
import { reconcilePayments } from "./clearinghouse";
import { expireStaleHolds, pollPendingPayments } from "./payments";
import { purgeRateLimits } from "./rate-limits";
import { moveTripsAlong } from "./reports";
import { retryDueSms } from "./sms";
import { flushApiRequests, prepareApiRequestPartitions } from "./telemetry";
import { runTripGeneration } from "./timetables";

// The API's background jobs, each with how often it is due. Whatever starts them (a timer in the
// long-running API, the traffic and the scheduler on Vercel), a job runs at most once per interval
// across all instances: its turn is claimed in job_runs. Every job is safe to run again.
const JOBS: { name: string; everySeconds: number; run: () => Promise<unknown> }[] = [
  // Unpaid 60-second seat holds go back on sale (SRS 4.2, 7.1).
  { name: "seat-holds", everySeconds: 5, run: expireStaleHolds },
  // Mobile Money payments whose answer hasn't come are asked about (SRS 7.1).
  { name: "payments", everySeconds: 15, run: pollPendingPayments },
  // Failed SMS are retried twice within 5 minutes (SRS 7.2).
  { name: "sms-retries", everySeconds: 30, run: retryDueSms },
  // Trips depart and arrive as their times pass (SRS 2.1 driver logs and trip lists).
  { name: "trip-status", everySeconds: 60, run: moveTripsAlong },
  // Payments, provider callbacks and bookings are compared for the admin (SRS 8.2).
  { name: "reconciliation", everySeconds: 600, run: reconcilePayments },
  // Rate-limit counters only matter for their current minute.
  { name: "rate-limits", everySeconds: 600, run: purgeRateLimits },
  // Timetables keep two weeks of trips ahead (SRS 4.1).
  { name: "trip-generation", everySeconds: 3600, run: runTripGeneration },
  // The request log's monthly partitions are made three months ahead.
  { name: "log-partitions", everySeconds: 86_400, run: prepareApiRequestPartitions },
];

export type JobReport = Record<string, string>;

/** Runs every job whose turn has come; returns what each did ("skipped" when not due). */
export async function runDueJobs(): Promise<JobReport> {
  const report: JobReport = {};
  // Requests this instance logged are written first: they're lost if the instance stops.
  report["api-log"] = String(await flushApiRequests().catch(() => 0));
  for (const job of JOBS) {
    let claimed = false;
    try {
      claimed = await claimJob(job.name, job.everySeconds);
    } catch (err) {
      report[job.name] = "not claimed (database unavailable)";
      logger.warn(`Job ${job.name} not claimed`, errorFields(err));
      continue;
    }
    if (!claimed) {
      report[job.name] = "skipped";
      continue;
    }
    try {
      const result = await job.run();
      report[job.name] =
        result === undefined ? "done" : typeof result === "object" ? JSON.stringify(result) : String(result);
      await finishJob(job.name, { result: report[job.name], error: null });
    } catch (err) {
      report[job.name] = `failed: ${(err as Error).message}`;
      logger.warn(`Job ${job.name} failed`, errorFields(err));
      await finishJob(job.name, { result: null, error: (err as Error).message }).catch(() => {});
    }
  }
  return report;
}

let lastAttempt = 0;

/**
 * Runs the due jobs if this instance hasn't tried in the last 10 seconds: called after each answer
 * on Vercel, so the jobs keep running while there is traffic.
 */
export async function runDueJobsThrottled(): Promise<void> {
  if (Date.now() - lastAttempt < 10_000) return;
  lastAttempt = Date.now();
  await runDueJobs();
}

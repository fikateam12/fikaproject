import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { backgroundSettled } from "../server/lib/background";
import { claimJob } from "../server/models/jobs";
import { runDueJobs } from "../server/services/jobs";
import { startTestDatabase } from "./helpers/database";
import { startTestServer } from "./helpers/http";

// The background jobs as they run on Vercel (SRS 4.2, 7.1, 7.2, 8.2): started by traffic and by a
// scheduler instead of timers, each at most once per interval whoever starts it.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
});
after(async () => {
  await api.close();
  await backgroundSettled();
  await stopDatabase();
  // Let the database's sockets finish closing before the runner force-exits: on Windows, exiting
  // while one closes aborts the process (libuv "UV_HANDLE_CLOSING").
  await new Promise((resolve) => setTimeout(resolve, 1000));
});

describe("background jobs", () => {
  it("run each job once per interval, however often they are started", async () => {
    const first = await runDueJobs();
    assert.equal(first["seat-holds"], "0", JSON.stringify(first));
    assert.notEqual(first["log-partitions"], "skipped");
    const again = await runDueJobs();
    for (const name of ["seat-holds", "payments", "reconciliation", "trip-generation", "log-partitions"]) {
      assert.equal(again[name], "skipped", `${name} ran twice: ${JSON.stringify(again)}`);
    }
    const { rows } = await db().query<{ name: string; last_error: string | null }>(
      "select name, last_error from job_runs order by name",
    );
    assert.equal(rows.length, 8);
    assert.ok(
      rows.every((r) => r.last_error === null),
      JSON.stringify(rows),
    );
  });

  it("let only one of two simultaneous callers take a job's turn", async () => {
    const claims = await Promise.all([claimJob("test-job", 60), claimJob("test-job", 60)]);
    assert.deepEqual(claims.sort(), [false, true]);
    // Due again once its interval has passed.
    await db().query(
      "update job_runs set last_started_at = now() - interval '61 seconds' where name = 'test-job'",
    );
    assert.equal(await claimJob("test-job", 60), true);
  });

  it("are started by the scheduler only with its secret", async () => {
    const anyone = await api.client().request("GET", "/internal/jobs");
    assert.equal(anyone.status, 403);
    const wrong = await api
      .client()
      .request("GET", "/internal/jobs", undefined, { authorization: "Bearer nope" });
    assert.equal(wrong.status, 403);
    const cron = await api
      .client()
      .request<{ jobs: Record<string, string> }>("GET", "/internal/jobs", undefined, {
        authorization: "Bearer cron-test-secret",
      });
    assert.equal(cron.status, 200, JSON.stringify(cron.body));
    assert.ok("seat-holds" in cron.body.jobs);
  });
});

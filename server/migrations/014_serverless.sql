-- Running the API inside Next.js on Vercel, where no process stays up between requests.

-- The background jobs (seat holds, payment checks, SMS retries, trip status, reconciliation, …) are
-- started by incoming traffic and by a scheduler instead of timers. Each job claims its turn here,
-- so it runs once per interval however many API instances try at the same moment.
CREATE TABLE "job_runs" (
  "name" varchar(40) PRIMARY KEY,
  "every_seconds" int NOT NULL,
  "last_started_at" timestamptz,
  "last_finished_at" timestamptz,
  "last_result" text,
  "last_error" text
);

-- Uploaded files (company logos, at most 512 KB) kept in the database: Vercel functions have no
-- lasting disk. STORAGE_DRIVER=s3 still sends them to object storage instead.
CREATE TABLE "stored_files" (
  "key" varchar(200) PRIMARY KEY,
  "content_type" varchar(100) NOT NULL,
  "data" bytea NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

-- API request logs split by month (SRS 2.1 monitoring, SRS 8.2 five-year retention). Every request is
-- logged, so the table grows fastest of all; one partition per Kigali calendar month keeps the
-- telemetry queries on the months they ask about, and a month past retention can later be detached
-- and archived in one statement instead of a long DELETE.

ALTER TABLE "api_request_logs" RENAME TO "api_request_logs_unpartitioned";
ALTER INDEX "api_request_logs_pkey" RENAME TO "api_request_logs_unpartitioned_pkey";
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT indexname FROM pg_indexes
    WHERE schemaname = current_schema() AND tablename = 'api_request_logs_unpartitioned'
      AND indexname <> 'api_request_logs_unpartitioned_pkey'
  LOOP
    EXECUTE format('DROP INDEX %I', r.indexname);
  END LOOP;
END $$;

-- Same columns as before; the primary key has to include the partition column.
CREATE TABLE "api_request_logs" (
  "id" uuid NOT NULL DEFAULT (gen_random_uuid()),
  "method" varchar(10) NOT NULL,
  "path" text NOT NULL,
  "status_code" int NOT NULL,
  "duration_ms" int,
  "user_id" uuid REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE,
  "admin_id" uuid REFERENCES "admins" ("id") DEFERRABLE INITIALLY IMMEDIATE,
  "ip_address" varchar(45),
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "actor_type" varchar(10),
  "actor_id" uuid,
  "request_id" varchar(20),
  PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");

COMMENT ON TABLE "api_request_logs" IS 'Every API request (route pattern, status, time, account), one partition per Kigali month. Kept 5 years (SRS 8.2).';
COMMENT ON COLUMN "api_request_logs"."method" IS 'GET | POST | PUT | PATCH | DELETE';

CREATE INDEX ON "api_request_logs" ("created_at");
CREATE INDEX ON "api_request_logs" ("created_at") WHERE "status_code" >= 500;

-- Catches a request whose month has no partition yet, so a log write never fails.
CREATE TABLE "api_request_logs_default" PARTITION OF "api_request_logs" DEFAULT;

-- Creates the partition of the Kigali month containing `month_of` (api_request_logs_y2026m10), if
-- missing. Requests of that month already caught by the default partition move into it. Returns
-- whether a partition was created.
CREATE FUNCTION api_request_logs_add_partition(month_of timestamptz) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
  local_month timestamp := date_trunc('month', month_of AT TIME ZONE 'Africa/Kigali');
  starts timestamptz := local_month AT TIME ZONE 'Africa/Kigali';
  ends timestamptz := (local_month + interval '1 month') AT TIME ZONE 'Africa/Kigali';
  part text := 'api_request_logs_' || to_char(local_month, '"y"YYYY"m"MM');
BEGIN
  -- Two API instances may run this at once.
  PERFORM pg_advisory_xact_lock(hashtext('api_request_logs_add_partition'));
  IF to_regclass(quote_ident(part)) IS NOT NULL THEN
    RETURN false;
  END IF;
  CREATE TEMPORARY TABLE api_request_logs_moving AS
    SELECT * FROM "api_request_logs_default" WHERE "created_at" >= starts AND "created_at" < ends;
  DELETE FROM "api_request_logs_default" WHERE "created_at" >= starts AND "created_at" < ends;
  EXECUTE format(
    'CREATE TABLE %I PARTITION OF "api_request_logs" FOR VALUES FROM (%L) TO (%L)', part, starts, ends
  );
  INSERT INTO "api_request_logs" SELECT * FROM api_request_logs_moving;
  DROP TABLE api_request_logs_moving;
  RETURN true;
END $$;

-- Makes sure this month and the next `months_ahead` have partitions; the API calls it every day.
-- Returns how many partitions it created.
CREATE FUNCTION api_request_logs_add_partitions(months_ahead int DEFAULT 2) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  created int := 0;
BEGIN
  FOR m IN 0..months_ahead LOOP
    IF api_request_logs_add_partition(now() + make_interval(months => m)) THEN
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END $$;

-- Partitions for every month already logged, then the rows themselves.
DO $$
DECLARE
  first_at timestamptz;
  m timestamptz;
BEGIN
  SELECT min("created_at") INTO first_at FROM "api_request_logs_unpartitioned";
  m := coalesce(first_at, now());
  WHILE m < now() LOOP
    PERFORM api_request_logs_add_partition(m);
    m := m + interval '1 month';
  END LOOP;
  PERFORM api_request_logs_add_partitions(2);
END $$;

INSERT INTO "api_request_logs" ("id", "method", "path", "status_code", "duration_ms", "user_id", "admin_id",
  "ip_address", "created_at", "actor_type", "actor_id", "request_id")
SELECT "id", "method", "path", "status_code", "duration_ms", "user_id", "admin_id", "ip_address", "created_at",
  "actor_type", "actor_id", "request_id"
FROM "api_request_logs_unpartitioned";

DROP TABLE "api_request_logs_unpartitioned";

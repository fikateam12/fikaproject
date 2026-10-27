-- USSD sessions (SRS 5.1): the state of each *786*X# session, tied to the telecom's SessionId and
-- the caller's phone number, kept in PostgreSQL instead of a key-value store. Rows stay after the
-- session ends: they are the USSD session telemetry the master admin sees (SRS 2.1).

CREATE TABLE "ussd_sessions" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "session_id" varchar(100) NOT NULL,
  "phone_number" varchar(20) NOT NULL,
  "service_code" varchar(40) NOT NULL,
  "language" varchar(2) NOT NULL DEFAULT 'rw',
  "step" varchar(20) NOT NULL,
  "state" jsonb NOT NULL DEFAULT '{}',
  -- The telecom's cumulative Text ("1*2*1") and the answer given to it: a request repeated by the
  -- network gets the same answer instead of being handled twice.
  "last_text" text NOT NULL DEFAULT '',
  "last_response" text NOT NULL DEFAULT '',
  "requests" int NOT NULL DEFAULT 0,
  "slowest_ms" int NOT NULL DEFAULT 0,
  "booking_id" uuid,
  "outcome" varchar(20),
  "started_at" timestamptz NOT NULL DEFAULT (now()),
  "updated_at" timestamptz NOT NULL DEFAULT (now()),
  UNIQUE ("session_id", "phone_number"),
  CHECK ("language" IN ('rw', 'en', 'fr')),
  CHECK ("outcome" IN ('payment_requested', 'cancelled', 'no_trips', 'failed', 'rate_limited'))
);

ALTER TABLE "ussd_sessions" ADD FOREIGN KEY ("booking_id") REFERENCES "bookings" ("id");
CREATE INDEX ON "ussd_sessions" ("started_at");
CREATE INDEX ON "ussd_sessions" ("phone_number", "started_at");

COMMENT ON COLUMN "ussd_sessions"."outcome" IS 'How the session ended; null while open or when the caller hung up.';
COMMENT ON COLUMN "ussd_sessions"."slowest_ms" IS 'Slowest answer of the session; SRS 8.1 allows 1.5 s.';

-- Bus company operations and the Master System Admin's controls (SRS 2.1, 3.3, 4.1 to 4.3), on top
-- of the base schema: driver names, a fare per route, timetables tied to a bus and a driver, the
-- seat inventory of each trip, one RURA cap per route and company API keys.

-- ── Companies ────────────────────────────────────────────────────────────────
ALTER TABLE "companies" ADD COLUMN "suspension_reason" text;

-- Keys a bus company's own systems use to call the API (SRS 2.1). Only a SHA-256 of the key is
-- stored; the key itself is shown once, when the Master System Admin issues it.
CREATE TABLE "company_api_keys" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "name" varchar(80) NOT NULL,
  "key_prefix" varchar(16) NOT NULL,
  "key_hash" char(64) UNIQUE NOT NULL,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "last_used_at" timestamptz,
  "revoked_at" timestamptz
);
ALTER TABLE "company_api_keys" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "company_api_keys" ADD FOREIGN KEY ("created_by") REFERENCES "admins" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "company_api_keys" ("company_id");

-- ── RURA fare caps (SRS 4.3) ─────────────────────────────────────────────────
-- location_fares is the cap matrix. A cap covers both directions of a pair, so there is one row per
-- pair and road (via). source tells caps from the RURA registry, caps an admin set or changed, and
-- the sample caps of the SRS 9.1 test data.
ALTER TABLE "location_fares" ADD COLUMN "source" varchar(10) NOT NULL DEFAULT 'rura';
ALTER TABLE "location_fares" ADD COLUMN "updated_by" uuid;
ALTER TABLE "location_fares" ADD FOREIGN KEY ("updated_by") REFERENCES "admins" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "location_fares" ADD CHECK ("source" IN ('rura', 'admin', 'test'));
ALTER TABLE "location_fares" ADD CHECK ("base_price_rwf" > 0);
ALTER TABLE "location_fares" ADD CHECK ("origin_id" <> "destination_id");
CREATE UNIQUE INDEX "location_fares_pair" ON "location_fares" (
  least("origin_id", "destination_id"),
  greatest("origin_id", "destination_id"),
  coalesce("via_id", '00000000-0000-0000-0000-000000000000'::uuid)
);

-- ── Fleet and drivers (SRS 2.1) ──────────────────────────────────────────────
ALTER TABLE "buses" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT (now());
ALTER TABLE "buses" ADD CHECK ("status" IN ('active', 'maintenance', 'retired'));
ALTER TABLE "buses" ADD CHECK ("total_seats" BETWEEN 1 AND 99);
CREATE INDEX ON "buses" ("company_id");
CREATE INDEX ON "bus_seats" ("bus_id");

ALTER TABLE "drivers" ADD COLUMN "full_name" varchar(120) NOT NULL DEFAULT '';
ALTER TABLE "drivers" ALTER COLUMN "full_name" DROP DEFAULT;
ALTER TABLE "drivers" ADD CHECK ("status" IN ('available', 'inactive'));
CREATE INDEX ON "drivers" ("company_id");

-- ── Routes and timetables (SRS 4.1) ──────────────────────────────────────────
-- The fare of a route (seat pricing per route, SRS 2.1), checked against the RURA cap. Trips copy it.
ALTER TABLE "routes" ADD COLUMN "price_rwf" float NOT NULL CHECK ("price_rwf" > 0);
ALTER TABLE "routes" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT (now());
ALTER TABLE "routes" ADD CHECK ("origin_id" <> "dest_id");
CREATE INDEX ON "routes" ("company_id");
CREATE INDEX ON "routes" ("origin_id", "dest_id");

-- A recurring departure: the days it runs (ISO weekdays, 1 = Monday), with the bus and the driver
-- assigned to it. Trips are generated from it a few days ahead.
ALTER TABLE "route_schedules" ADD COLUMN "bus_id" uuid NOT NULL;
ALTER TABLE "route_schedules" ADD COLUMN "driver_id" uuid NOT NULL;
ALTER TABLE "route_schedules" ADD COLUMN "created_at" timestamptz NOT NULL DEFAULT (now());
ALTER TABLE "route_schedules" ADD FOREIGN KEY ("bus_id") REFERENCES "buses" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "route_schedules" ADD FOREIGN KEY ("driver_id") REFERENCES "drivers" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "route_schedules" ADD CHECK ("days_of_week" ~ '^[1-7]{1,7}$');
CREATE INDEX ON "route_schedules" ("route_id");

-- ── Trips and their seats (SRS 3.3, 4.1, 4.2) ────────────────────────────────
ALTER TABLE "trips" ADD COLUMN "cancel_reason" text;
ALTER TABLE "trips" ADD CHECK ("status" IN ('scheduled', 'boarding', 'departed', 'arrived', 'cancelled'));
ALTER TABLE "trips" ADD CHECK ("price_rwf" > 0);
ALTER TABLE "trips" ADD CHECK ("available_seats" >= 0);
CREATE UNIQUE INDEX "trips_schedule_departure" ON "trips" ("schedule_id", "departure_time") WHERE "schedule_id" IS NOT NULL;
CREATE INDEX ON "trips" ("departure_time");
CREATE INDEX ON "trips" ("route_id", "departure_time");
CREATE INDEX ON "trips" ("bus_id", "departure_time");
CREATE INDEX ON "trips" ("driver_id", "departure_time");

-- The inventory of a trip: one row per seat of its bus. Bookings lock these rows with
-- SELECT ... FOR UPDATE, take the lowest free position, hold it for 60 seconds and mark it booked
-- once paid (SRS 3.3, 4.2).
CREATE TABLE "trip_seats" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "trip_id" uuid NOT NULL,
  "bus_seat_id" uuid NOT NULL,
  "seat_number" varchar(5) NOT NULL,
  "position" int NOT NULL,
  "status" varchar(10) NOT NULL DEFAULT 'available',
  "held_until" timestamptz,
  "booking_id" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("status" IN ('available', 'held', 'booked')),
  CHECK ("status" <> 'held' OR "held_until" IS NOT NULL),
  UNIQUE ("trip_id", "bus_seat_id"),
  UNIQUE ("trip_id", "position")
);
ALTER TABLE "trip_seats" ADD FOREIGN KEY ("trip_id") REFERENCES "trips" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "trip_seats" ADD FOREIGN KEY ("bus_seat_id") REFERENCES "bus_seats" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "trip_seats" ADD FOREIGN KEY ("booking_id") REFERENCES "bookings" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "trip_seats" ("trip_id", "status", "position");

COMMENT ON TABLE "trip_seats" IS 'Seat inventory of a trip (SRS 3.3, 4.2): available, held for 60 seconds during checkout, or booked.';
COMMENT ON TABLE "company_api_keys" IS 'API keys of bus companies (SRS 2.1); key_hash is a SHA-256 of the key.';
COMMENT ON COLUMN "location_fares"."source" IS 'rura = RURA registry, admin = set or changed by a FIKA admin, test = SRS 9.1 sample cap';

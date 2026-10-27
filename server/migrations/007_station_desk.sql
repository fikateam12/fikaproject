-- The station desk (SRS 2.1, 3.5, 4.4, 8.2): cash sales recorded in an append-only daily cash
-- ledger per desk, the cashier's end-of-day reconciliation, offline sales that could not get a seat
-- when they were synced, and boarding checks.

-- ── Tickets ──────────────────────────────────────────────────────────────────
-- redeemed_at: the paper ticket was handed over (at a cash sale, or collected with the SMS code).
-- boarded_at: the passenger was checked at the bus. Each happens once.
ALTER TABLE "tickets" ADD COLUMN "boarded_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "offline_recorded_at" timestamptz;
COMMENT ON COLUMN "bookings"."offline_recorded_at" IS 'When a desk sold this offline; the booking itself was made at sync (SRS 3.5).';

-- ── A generic guard for append-only tables ───────────────────────────────────
CREATE FUNCTION "forbid_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

-- ── Offline sales that found the bus full at sync (SRS 3.5) ──────────────────
-- The cash was taken while offline, so the money is in the ledger even though no seat could be given.
-- The cashier settles it, for now by refunding the passenger.
CREATE TABLE "desk_sale_conflicts" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "station_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "trip_id" uuid NOT NULL,
  "seats" int NOT NULL,
  "passenger_name" varchar(120),
  "passenger_phone" varchar(20) NOT NULL,
  "amount_rwf" int NOT NULL,
  "offline_client_id" varchar(100) UNIQUE NOT NULL,
  "client_hash" char(64),
  "recorded_at" timestamptz NOT NULL,
  "reason" varchar(40) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "resolved_at" timestamptz,
  "resolution" varchar(20),
  "resolved_by" uuid,
  CHECK ("seats" > 0 AND "amount_rwf" >= 0),
  CHECK ("resolution" IS NULL OR "resolution" IN ('refunded'))
);
ALTER TABLE "desk_sale_conflicts" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_sale_conflicts" ADD FOREIGN KEY ("station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_sale_conflicts" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_sale_conflicts" ADD FOREIGN KEY ("trip_id") REFERENCES "trips" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_sale_conflicts" ADD FOREIGN KEY ("resolved_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "desk_sale_conflicts" ("staff_id") WHERE "resolved_at" IS NULL;

-- ── The station's daily cash liability ledger (SRS 8.2) ──────────────────────
-- One entry per cash sale (positive) or cash refund (negative), per desk (cashier) and Kigali day.
-- Entries can't be changed or deleted, by anyone.
CREATE TABLE "cash_ledger_entries" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "station_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_date" date NOT NULL,
  "entry_type" varchar(20) NOT NULL,
  "amount_rwf" int NOT NULL,
  "booking_id" uuid,
  "conflict_id" uuid,
  "offline_client_id" varchar(100),
  "client_hash" char(64),
  "recorded_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("entry_type" IN ('ticket_sale', 'refund')),
  CHECK (("entry_type" = 'ticket_sale') = ("amount_rwf" >= 0))
);
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("booking_id") REFERENCES "bookings" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("conflict_id") REFERENCES "desk_sale_conflicts" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "cash_ledger_entries" ("staff_id", "business_date");
CREATE INDEX ON "cash_ledger_entries" ("station_id", "business_date");
CREATE INDEX ON "cash_ledger_entries" ("company_id", "business_date");
CREATE TRIGGER "cash_ledger_no_change" BEFORE UPDATE OR DELETE ON "cash_ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "cash_ledger_no_truncate" BEFORE TRUNCATE ON "cash_ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_change"();

-- ── End-of-day reconciliation of a desk (SRS 2.1) ────────────────────────────
-- The cashier counts the cash; the difference with the ledger is kept for the operator to review.
CREATE TABLE "desk_reconciliations" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "station_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_date" date NOT NULL,
  "expected_rwf" int NOT NULL,
  "counted_rwf" int NOT NULL,
  "difference_rwf" int GENERATED ALWAYS AS ("counted_rwf" - "expected_rwf") STORED,
  "note" text,
  "closed_at" timestamptz NOT NULL DEFAULT (now()),
  UNIQUE ("staff_id", "business_date"),
  CHECK ("counted_rwf" >= 0)
);
ALTER TABLE "desk_reconciliations" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_reconciliations" ADD FOREIGN KEY ("station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "desk_reconciliations" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "desk_reconciliations" ("company_id", "business_date");
CREATE TRIGGER "desk_reconciliations_no_change" BEFORE UPDATE OR DELETE ON "desk_reconciliations"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();

COMMENT ON TABLE "cash_ledger_entries" IS 'Daily cash liability ledger of each desk (SRS 8.2); append-only.';
COMMENT ON TABLE "desk_reconciliations" IS 'A cashier''s end-of-day cash count against the ledger; append-only.';
COMMENT ON TABLE "desk_sale_conflicts" IS 'Offline cash sales that found no seat when synced (SRS 3.5).';

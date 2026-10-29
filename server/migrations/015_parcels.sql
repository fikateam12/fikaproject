-- Parcel logistics (SRS section 6): parcels logged at an origin station desk with the fee agreed with
-- the sender, a parcel ID (FK-761932) and a 6-digit pickup code, carried by the company's buses and
-- handed over at the destination desk against the receiver's phone number and that code.

CREATE TABLE "parcels" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  -- FK- and six digits, as on the receipt (6.2.1 stage 3)
  "parcel_code" varchar(12) UNIQUE NOT NULL,
  "company_id" uuid NOT NULL,
  "origin_station_id" uuid NOT NULL,
  "destination_station_id" uuid NOT NULL,
  "sender_name" varchar(120) NOT NULL,
  "sender_phone" varchar(20) NOT NULL,
  "receiver_name" varchar(120) NOT NULL,
  "receiver_phone" varchar(20) NOT NULL,
  "description" varchar(300) NOT NULL,
  -- Agreed at the desk; FIKA computes no price (6.2.1 stage 1)
  "fee_rwf" int NOT NULL,
  "payment_method" varchar(10) NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'logged',
  -- The pickup code: encrypted so a lost receipt can be reissued with it (6.2.2 A), and hashed with
  -- its own salt so a desk can check it offline without holding the codes (6.2.2 B)
  "pickup_code_encrypted" text NOT NULL,
  "pickup_code_salt" char(32) NOT NULL,
  "pickup_code_hash" char(64) NOT NULL,
  "logged_by" uuid NOT NULL,
  "logged_at" timestamptz NOT NULL,
  "offline_client_id" varchar(100) UNIQUE,
  "dispatched_at" timestamptz,
  "dispatched_by" uuid,
  "arrived_at" timestamptz,
  "arrived_by" uuid,
  "delivered_at" timestamptz,
  "delivered_by" uuid,
  "offline_verified_at" timestamptz,
  "disputed_at" timestamptz,
  "dispute_reason" varchar(500),
  "disputed_by" uuid,
  "dispute_resolved_at" timestamptz,
  "dispute_resolution" varchar(500),
  "dispute_resolved_by" uuid,
  "reprints" int NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("parcel_code" ~ '^FK-[0-9]{6}$'),
  CHECK ("fee_rwf" >= 0),
  CHECK ("payment_method" IN ('cash', 'momo')),
  CHECK ("status" IN ('logged', 'in_transit', 'ready_for_pickup', 'delivered')),
  CHECK ("origin_station_id" <> "destination_station_id"),
  CHECK (("status" = 'delivered') = ("delivered_at" IS NOT NULL))
);
ALTER TABLE "parcels" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("origin_station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("destination_station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("logged_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("dispatched_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("arrived_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("delivered_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("disputed_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcels" ADD FOREIGN KEY ("dispute_resolved_by") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "parcels" ("company_id", "logged_at");
CREATE INDEX ON "parcels" ("origin_station_id", "logged_at");
CREATE INDEX ON "parcels" ("destination_station_id", "status");
CREATE INDEX ON "parcels" ("sender_phone");
CREATE INDEX ON "parcels" ("receiver_phone");
CREATE INDEX ON "parcels" ("logged_by", "logged_at");

-- Every step of a parcel's custody and every receipt reissue, who did it, where and when (6.2.1
-- stage 5, 6.2.2 A, 6.3.3 B agent accountability). Append-only, like the cash ledger.
CREATE TABLE "parcel_events" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "parcel_id" uuid NOT NULL,
  "event" varchar(20) NOT NULL,
  "actor_type" varchar(10) NOT NULL,
  "actor_id" uuid NOT NULL,
  "station_id" uuid,
  "at" timestamptz NOT NULL,
  "offline" boolean NOT NULL DEFAULT false,
  "details" text,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("event" IN ('logged', 'dispatched', 'arrived', 'delivered', 'reprinted', 'resent', 'disputed', 'resolved')),
  CHECK ("actor_type" IN ('staff', 'admin'))
);
ALTER TABLE "parcel_events" ADD FOREIGN KEY ("parcel_id") REFERENCES "parcels" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "parcel_events" ADD FOREIGN KEY ("station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "parcel_events" ("parcel_id", "at");
CREATE INDEX ON "parcel_events" ("actor_id", "at");
CREATE TRIGGER "parcel_events_no_change" BEFORE UPDATE OR DELETE ON "parcel_events"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();

-- Parcel IDs set aside for a desk while it is online, so parcels logged offline get a final ID on
-- their printed receipt (6.2.3 B).
CREATE TABLE "parcel_code_reservations" (
  "parcel_code" varchar(12) PRIMARY KEY,
  "staff_id" uuid NOT NULL,
  "reserved_at" timestamptz NOT NULL DEFAULT (now()),
  "used_at" timestamptz,
  CHECK ("parcel_code" ~ '^FK-[0-9]{6}$')
);
ALTER TABLE "parcel_code_reservations" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "parcel_code_reservations" ("staff_id") WHERE "used_at" IS NULL;

-- A company's guide prices by parcel size or type (6.3.2 "Manage Pricing Rates / Size Rules"):
-- the desk can start from one, the fee stays what is agreed with the sender.
CREATE TABLE "parcel_rates" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "label" varchar(60) NOT NULL,
  "fee_rwf" int NOT NULL,
  "position" int NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("fee_rwf" >= 0)
);
ALTER TABLE "parcel_rates" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "parcel_rates" ("company_id", "position");

-- Batches of offline work a desk sent back (6.2.3 B), for the admin's sync health view.
CREATE TABLE "parcel_sync_batches" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "staff_id" uuid NOT NULL,
  "company_id" uuid NOT NULL,
  "station_id" uuid,
  "parcels" int NOT NULL,
  "handovers" int NOT NULL,
  "conflicts" int NOT NULL,
  "rejected" int NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT (now())
);
CREATE INDEX ON "parcel_sync_batches" ("received_at");

-- Parcel fees paid in cash go into the desk's cash ledger like ticket sales (SRS 8.2).
ALTER TABLE "cash_ledger_entries" ADD COLUMN "parcel_id" uuid;
ALTER TABLE "cash_ledger_entries" ADD FOREIGN KEY ("parcel_id") REFERENCES "parcels" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "cash_ledger_entries" DROP CONSTRAINT "cash_ledger_entries_entry_type_check";
ALTER TABLE "cash_ledger_entries" DROP CONSTRAINT "cash_ledger_entries_check";
ALTER TABLE "cash_ledger_entries" ADD CHECK ("entry_type" IN ('ticket_sale', 'parcel_fee', 'refund'));
ALTER TABLE "cash_ledger_entries" ADD CHECK (("entry_type" = 'refund') = ("amount_rwf" < 0));

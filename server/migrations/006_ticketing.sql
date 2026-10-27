-- The ticketing engine (SRS 3.2, 3.3, 4.2, 4.4, 7.1, 7.2): bookings that hold seats for 60 seconds
-- while Mobile Money is paid, payments with idempotency keys and provider references, tickets with
-- their ticket ID and validation code, and the log of every SMS sent.

-- ── Bookings ─────────────────────────────────────────────────────────────────
ALTER TABLE "bookings" ADD COLUMN "channel" varchar(10) NOT NULL DEFAULT 'web';
ALTER TABLE "bookings" ADD COLUMN "hold_expires_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "confirmed_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "passenger_name" varchar(120);
ALTER TABLE "bookings" ADD COLUMN "passenger_phone" varchar(20);
ALTER TABLE "bookings" ADD COLUMN "language" varchar(5) NOT NULL DEFAULT 'rw';
ALTER TABLE "bookings" ADD COLUMN "agent_id" uuid;
ALTER TABLE "bookings" ADD COLUMN "staff_id" uuid;
ALTER TABLE "bookings" ALTER COLUMN "status" SET DEFAULT 'pending_payment';
ALTER TABLE "bookings" ADD CHECK ("channel" IN ('web', 'ussd', 'desk', 'agent'));
ALTER TABLE "bookings" ADD CHECK ("status" IN ('pending_payment', 'confirmed', 'expired', 'cancelled'));
ALTER TABLE "bookings" ADD CHECK ("seats_count" BETWEEN 1 AND 20);
ALTER TABLE "bookings" ADD FOREIGN KEY ("agent_id") REFERENCES "field_agents" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "bookings" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "bookings" ("user_id", "booked_at" DESC);
CREATE INDEX ON "bookings" ("trip_id");
CREATE INDEX ON "bookings" ("agent_id", "booked_at" DESC);
CREATE INDEX "bookings_open_holds" ON "bookings" ("hold_expires_at") WHERE "status" = 'pending_payment';
CREATE INDEX ON "booking_seats" ("booking_id");

-- ── Payments (SRS 3.3, 7.1) ──────────────────────────────────────────────────
-- One payment per booking. A retry of the same checkout with the same X-Idempotency-Key gets the same
-- payment back instead of a second Mobile Money push. A success that arrives after the hold expired
-- (and the seats went back on sale) is marked refund_due rather than confirming the booking.
ALTER TABLE "payments" ADD COLUMN "provider_ref" varchar(100);
ALTER TABLE "payments" ADD COLUMN "idempotency_key" varchar(100);
ALTER TABLE "payments" ADD COLUMN "failure_reason" text;
ALTER TABLE "payments" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT (now());
ALTER TABLE "payments" ADD CHECK ("provider" IN ('mtn', 'airtel', 'cash'));
ALTER TABLE "payments" ADD CHECK (
  "status" IN ('pending', 'successful', 'failed', 'cancelled', 'expired', 'refund_due', 'refunded')
);
CREATE UNIQUE INDEX "payments_idempotency_key" ON "payments" ("idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE UNIQUE INDEX "payments_provider_ref" ON "payments" ("provider", "provider_ref") WHERE "provider_ref" IS NOT NULL;
CREATE INDEX "payments_pending" ON "payments" ("created_at") WHERE "status" = 'pending';
CREATE INDEX ON "mobile_money_callbacks" ("payment_id");
CREATE INDEX ON "payment_refunds" ("payment_id");

-- ── Tickets (SRS 4.4) ────────────────────────────────────────────────────────
-- Ticket ID "FK-89A2B" and validation code "89A2B", unique, as on the SMS receipt (SRS 7.2).
ALTER TABLE "tickets" ADD COLUMN "ticket_code" varchar(12) NOT NULL;
ALTER TABLE "tickets" ADD COLUMN "validation_code" varchar(8) NOT NULL;
ALTER TABLE "tickets" ADD COLUMN "redeemed_at" timestamptz;
CREATE UNIQUE INDEX ON "tickets" ("ticket_code");
CREATE UNIQUE INDEX ON "tickets" ("validation_code");
CREATE UNIQUE INDEX ON "tickets" ("seat_id");
CREATE INDEX ON "tickets" ("booking_id");

-- Boarding checks are made by station cashiers, operator admins and FIKA admins (SRS 2.2).
ALTER TABLE "ticket_scans" ADD COLUMN "staff_id" uuid;
ALTER TABLE "ticket_scans" ADD COLUMN "admin_id" uuid;
ALTER TABLE "ticket_scans" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "ticket_scans" ADD FOREIGN KEY ("admin_id") REFERENCES "admins" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX ON "ticket_scans" ("ticket_id");

-- ── SMS log (SRS 7.2) ────────────────────────────────────────────────────────
-- Every SMS with its delivery status. The text is encrypted (AES-256-GCM, SRS 8.2) because it may hold
-- a verification code; it is kept so that a failed send can be retried (twice, within 5 minutes).
CREATE TABLE "sms_messages" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "to_phone" varchar(20) NOT NULL,
  "purpose" varchar(30) NOT NULL,
  "language" varchar(5),
  "body_encrypted" text NOT NULL,
  "status" varchar(15) NOT NULL DEFAULT 'queued',
  "provider" varchar(20),
  "provider_ref" varchar(100),
  "attempts" int NOT NULL DEFAULT 0,
  "last_error" text,
  "next_attempt_at" timestamptz,
  "booking_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "sent_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("status" IN ('queued', 'sent', 'delivered', 'undeliverable', 'failed'))
);
ALTER TABLE "sms_messages" ADD FOREIGN KEY ("booking_id") REFERENCES "bookings" ("id") DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX "sms_messages_due" ON "sms_messages" ("next_attempt_at") WHERE "status" = 'queued';
CREATE INDEX ON "sms_messages" ("provider_ref");
CREATE INDEX ON "sms_messages" ("created_at");

COMMENT ON TABLE "sms_messages" IS 'Every SMS sent (SRS 7.2): status queued, sent, delivered, undeliverable or failed; text encrypted.';
COMMENT ON COLUMN "bookings"."hold_expires_at" IS 'End of the 60-second seat hold during payment (SRS 4.2).';

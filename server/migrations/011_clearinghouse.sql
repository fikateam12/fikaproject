-- FIKA's financial clearinghouse (SRS 2.1, 7.1, 8.2): payouts to bus companies, refunds of late
-- Mobile Money payments, and the mismatches the automatic reconciliation flags for review.

-- ── Payouts to bus companies ─────────────────────────────────────────────────
-- FIKA collects Mobile Money for the companies and keeps its commission; the companies keep the cash
-- they take at their desks and owe FIKA the commission on it. A payout settles every paid ticket not
-- yet settled up to a moment: net = Mobile Money - commission on it - commission on cash tickets
-- (negative when the company owes FIKA).
CREATE TABLE "partner_payouts" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "covers_until" timestamptz NOT NULL,
  "payments" int NOT NULL,
  "momo_rwf" int NOT NULL,
  "momo_fees_rwf" int NOT NULL,
  "cash_fees_rwf" int NOT NULL,
  "net_rwf" int NOT NULL,
  "reference" varchar(100) NOT NULL,
  "note" text,
  "paid_at" timestamptz NOT NULL DEFAULT (now()),
  "created_by" uuid NOT NULL
);
ALTER TABLE "partner_payouts" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "partner_payouts" ADD FOREIGN KEY ("created_by") REFERENCES "admins" ("id");
CREATE INDEX ON "partner_payouts" ("company_id", "paid_at");
CREATE TRIGGER "partner_payouts_no_change" BEFORE UPDATE OR DELETE ON "partner_payouts"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();

-- Each paid ticket's commission row says which payout settled it.
ALTER TABLE "platform_fees" ADD COLUMN "payout_id" uuid;
ALTER TABLE "platform_fees" ADD FOREIGN KEY ("payout_id") REFERENCES "partner_payouts" ("id");
CREATE INDEX ON "platform_fees" ("company_id", "created_at") WHERE NOT "settled";

-- ── Refunds of late payments (SRS 7.1) ───────────────────────────────────────
-- Paid back by hand until the providers' refund APIs are connected; the admin records the transfer.
ALTER TABLE "payment_refunds" ADD COLUMN "completed_at" timestamptz;
ALTER TABLE "payment_refunds" ADD COLUMN "completed_by" uuid;
ALTER TABLE "payment_refunds" ADD COLUMN "reference" varchar(100);
ALTER TABLE "payment_refunds" ADD FOREIGN KEY ("completed_by") REFERENCES "admins" ("id");
ALTER TABLE "payment_refunds" ADD CHECK ("status" IN ('pending', 'completed'));

-- ── Reconciliation mismatches (SRS 8.2 "Discrepancy Reporting") ───────────────
-- Found by comparing payments, provider callbacks and bookings. Each problem is flagged once (kind +
-- the payment, callback or booking it is about) and stays until an admin resolves it with a note.
CREATE TABLE "payment_discrepancies" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "kind" varchar(30) NOT NULL,
  "subject_id" uuid NOT NULL,
  "payment_id" uuid,
  "booking_id" uuid,
  "callback_id" uuid,
  "details" text,
  "detected_at" timestamptz NOT NULL DEFAULT (now()),
  "resolved_at" timestamptz,
  "resolved_by" uuid,
  "resolution_note" text,
  UNIQUE ("kind", "subject_id"),
  CHECK ("kind" IN ('paid_not_booked', 'booked_not_paid', 'amount_mismatch', 'callback_conflict',
    'unmatched_callback', 'stuck_pending'))
);
ALTER TABLE "payment_discrepancies" ADD FOREIGN KEY ("payment_id") REFERENCES "payments" ("id");
ALTER TABLE "payment_discrepancies" ADD FOREIGN KEY ("booking_id") REFERENCES "bookings" ("id");
ALTER TABLE "payment_discrepancies" ADD FOREIGN KEY ("callback_id") REFERENCES "mobile_money_callbacks" ("id");
ALTER TABLE "payment_discrepancies" ADD FOREIGN KEY ("resolved_by") REFERENCES "admins" ("id");
CREATE INDEX ON "payment_discrepancies" ("detected_at") WHERE "resolved_at" IS NULL;

CREATE INDEX ON "mobile_money_callbacks" ("received_at");
CREATE INDEX ON "platform_fees" ("created_at");
